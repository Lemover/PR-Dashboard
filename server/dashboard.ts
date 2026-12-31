import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";

import { ruleImportLimit, ruleRunImportLimit, ruleSearchLimit } from "../shared/contracts";
import type { AgentModels, Board, DiscoverReview, DiscoverReviewSource, PullDetails, RuleSummary, SavedPull } from "../shared/contracts";
import type { GitHub } from "./github";
import { collectToolName, inspectToolName, maxReviewTitleLength, reviewBriefToolName, reviewMetadataKey, reviewPrompt, ruleMetadataKey, rulePrompt, searchToolName } from "./prompts";
import { BoardStore, getPull, getRule, publicRule, putPull } from "./store";
import type { PullCheck, RuleRecord } from "./store";

export type PaseoApi = PluginHandlerContext["paseo"];
type PaseoAgentConfig = Parameters<PaseoApi["agents"]["create"]>[0]["config"];

const runTimeout = 15 * 60_000;
const fetchConcurrency = 3;

function reviewSubject(pull: PullDetails, introduction?: string | null): string {
  const firstSentence = introduction?.split(/[\u3002\uFF01\uFF1F\n]/u, 1)[0]?.trim();
  return (firstSentence || pull.title.trim() || pull.repository).replace(/\s+/gu, " ");
}

function reviewTitle(pull: PullDetails, introduction?: string | null): string {
  const subject = reviewSubject(pull, introduction).replace(/^(?:feat|fix|build|chore|ci|docs|perf|refactor|revert|style|test)(?:\([^)]*\))?!?:\s+/iu, "");
  const characters = Array.from(subject);
  if (characters.length <= maxReviewTitleLength) return `PR#${pull.number}\uFF1A${subject}`;

  const prefix = characters.slice(0, maxReviewTitleLength - 1).join("");
  const completeWords = /^[a-z0-9_-]/iu.test(characters[maxReviewTitleLength - 1]!)
    ? prefix.replace(/[a-z0-9_-]+$/iu, "").trimEnd()
    : prefix.trimEnd();
  return `PR#${pull.number}\uFF1A${completeWords || prefix.trimEnd()}…`;
}

function isGeneratedWorkspaceTitle(pull: PullDetails, name: string | null, introduction?: string | null): boolean {
  if (name === reviewTitle(pull)) return true;
  return [null, introduction].some((text) => {
    const subject = reviewSubject(pull, text);
    const characters = Array.from(subject);
    const previous = characters.length > 54 ? `${characters.slice(0, 53).join("").trimEnd()}…` : subject;
    return name === `PR#${pull.number}\uFF1A${previous}`;
  });
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message.split("\n")[0]!.slice(0, 350) : "The request failed.";
}

export function approvedPluginTools(names: string[]): NonNullable<PaseoAgentConfig["toolPolicy"]>["preapproved"] {
  return names.map((tool) => ({ kind: "mcp", server: "paseo", tool }));
}

async function codexModels(paseo: PaseoApi) {
  const { models, error } = await paseo.providers.listModels("codex");
  const defaultModel = models?.find((model) => model.isDefault) ?? models?.[0];
  if (!models || !defaultModel) throw new Error(error ?? "Configure a Codex model on this Paseo host to start an agent.");
  return { models: models.filter((model) => model.isSelectable !== false), defaultModel };
}

function selectCodexModel({ models, defaultModel }: Awaited<ReturnType<typeof codexModels>>, modelId: string | null) {
  if (modelId === null) return defaultModel;
  const model = models.find((entry) => entry.id === modelId);
  if (!model) throw new Error(`Codex model "${modelId}" is unavailable on this Paseo host. Choose another Agent model in PR Dashboard.`);
  return model;
}

export class Dashboard {
  private readonly openingReviews = new Map<string, Promise<{ agentId: string; metadataError?: unknown }>>();

  constructor(
    private readonly store: BoardStore,
    private readonly github: GitHub,
    private readonly workspaceDirectory: () => Promise<string>,
  ) {}

  async listAgentModels(paseo: PaseoApi): Promise<AgentModels> {
    const { models, defaultModel } = await codexModels(paseo);
    const describe = ({ id, label, thinkingOptions }: typeof defaultModel) => ({
      id, label, thinkingOptions: thinkingOptions?.map(({ id, label }) => ({ id, label })) ?? [],
    });
    return { models: models.map(describe), defaultModel: describe(defaultModel) };
  }

  async setAgentModel(modelId: string | null, paseo: PaseoApi): Promise<void> {
    if (modelId !== null) selectCodexModel(await codexModels(paseo), modelId);
    this.store.change((state) => { state.agentModelId = modelId; });
  }

  async setAgentThinking(modelId: string, thinkingOptionId: string | null, paseo: PaseoApi): Promise<void> {
    const catalog = await codexModels(paseo);
    this.store.change((state) => {
      const model = selectCodexModel(catalog, state.agentModelId);
      if (model.id !== modelId) throw new Error("The agent model changed. Reopen Thinking effort for the current model.");
      if (thinkingOptionId !== null && !model.thinkingOptions?.some((option) => option.id === thinkingOptionId)) {
        throw new Error(`Thinking effort "${thinkingOptionId}" is unavailable for ${model.label}.`);
      }
      state.agentThinkingOptionId = thinkingOptionId;
    });
  }

  async agentConfig(paseo: PaseoApi, allowedTools?: string[]): Promise<PaseoAgentConfig> {
    const catalog = await codexModels(paseo);
    const { agentModelId, agentThinkingOptionId } = this.store.read();
    const model = selectCodexModel(catalog, agentModelId);
    const selected = model.thinkingOptions?.find((option) => option.id === agentThinkingOptionId);
    const backgroundDefault = allowedTools ? model.thinkingOptions?.find((option) => option.id === "low") : undefined;
    const thinkingOptionId = selected?.id ?? backgroundDefault?.id;
    const config: PaseoAgentConfig = { provider: `codex/${model.id}`, modeId: "auto-review" };
    if (thinkingOptionId !== undefined) config.thinkingOptionId = thinkingOptionId;
    if (!allowedTools) return {
      ...config,
      toolPolicy: { preapproved: approvedPluginTools(["code_review_read_pr", "code_review_publish", "code_review_update", reviewBriefToolName]) },
    };
    return {
      ...config,
      toolPolicy: {
        unmatched: "deny",
        preapproved: approvedPluginTools(allowedTools),
        denyMessage: "Use the PR Dashboard tools supplied for this task.",
      },
    };
  }

  workspace(paseo: PaseoApi) {
    return this.workspaceDirectory().then((directory) => paseo.workspaces.open(directory));
  }

  private async reviewPlacement(pull: PullDetails) {
    const root = await this.workspaceDirectory();
    const key = createHash("sha256").update(JSON.stringify([root, pull.id])).digest("hex").slice(0, 16);
    return { root, directory: join(root, `PR-${pull.number}-${key}`), id: `wks_${key}` };
  }

  private async openReviewWorkspace(placement: Awaited<ReturnType<Dashboard["reviewPlacement"]>>, paseo: PaseoApi) {
    const workspace = paseo.workspaces.ref(placement.id);
    if (await workspace.refresh()) return workspace;

    await mkdir(placement.directory, { recursive: true, mode: 0o700 });
    const { projectId } = await paseo.workspaces.open(placement.root);
    if (!projectId) throw new Error("The prissue directory needs a Paseo project for its review workspaces.");
    await paseo.workspaces.create({
      workspaceId: placement.id,
      idempotencyKey: `pr-dashboard-workspace-${placement.id}`,
      source: { kind: "directory", path: placement.directory, projectId },
    });
    // Opening the path also restores a previously created workspace from Paseo's archive.
    const opened = await paseo.workspaces.open(placement.directory);
    if (opened.id !== placement.id) throw new Error("Paseo opened a different workspace for this PR directory.");
    return opened;
  }

  async applyReviewTitle(id: string, workspaceId: string, paseo: PaseoApi): Promise<void> {
    const state = this.store.read();
    const { pull } = getPull(state, id);
    if ((await this.reviewPlacement(pull)).id !== workspaceId) return;
    const workspace = paseo.workspaces.ref(workspaceId);
    if (!await workspace.refresh()) return;
    const introduction = state.briefs.find((brief) => brief.id === id && brief.updatedAt === pull.updatedAt)?.text;
    const title = reviewTitle(pull, introduction);
    // Update generated titles after a translation or when reopening an existing review.
    if (workspace.name !== title && isGeneratedWorkspaceTitle(pull, workspace.name, introduction)) await workspace.setTitle(title);
  }

  board(): Board {
    const now = Date.now();
    for (const rule of this.store.read().rules) {
      if (rule.run?.status === "running" && now - rule.run.startedAt > runTimeout) {
        this.failRule(rule.id, rule.run.agentId, "The rule did not finish in 15 minutes. Open its session for details or run it again.");
      }
    }
    return this.store.board();
  }

  setReviewer(login: string): void {
    this.store.change((state) => { state.reviewer = login; });
  }

  setDiscoverHidden(id: string, hidden: boolean): void {
    this.store.change((state) => {
      const ids = new Set(state.hiddenPullIds);
      if (hidden) ids.add(id);
      else ids.delete(id);
      state.hiddenPullIds = [...ids];
    });
  }

  async discoverReviews(pulls: DiscoverReviewSource[], reviewer: string): Promise<DiscoverReview[]> {
    return Promise.all(pulls.map(async ({ id, url, commentCount }) => {
      try {
        const review = await this.github.reviews(url, reviewer);
        if (review.decision !== "none" || commentCount === 0) return { id, review, error: null };

        const submittedAt = await this.github.conversationCommentAt(url, reviewer);
        return { id, review: submittedAt ? { decision: "commented", commit: null, submittedAt } : review, error: null };
      } catch (error) {
        return { id, review: null, error: messageOf(error) };
      }
    }));
  }

  private async check(url: string, login: string | null): Promise<PullCheck> {
    const checkedAt = Date.now();
    const pull = await this.github.pull(url, login);
    try {
      const review = login ? await this.github.reviews(pull.url, login) : null;
      return { pull, review, refreshError: null, checkedAt, checkedFor: login };
    } catch (error) {
      return { pull, review: null, refreshError: messageOf(error), checkedAt, checkedFor: login };
    }
  }

  async track(url: string, source: string): Promise<SavedPull> {
    const check = await this.check(url, this.store.read().reviewer);
    return this.store.change((state) => putPull(state, check, source).entry);
  }

  async refresh(ids: string[]): Promise<SavedPull[]> {
    const initial = this.store.read();
    return Promise.all([...new Set(ids)].map(async (id) => {
      const entry = getPull(initial, id);
      const startedAt = Date.now();
      try {
        const check = await this.check(entry.pull.url, initial.reviewer);
        if (check.pull.id !== id) throw new Error("GitHub redirected this URL to a different pull request.");
        return this.store.change((state) => putPull(state, check).entry);
      } catch (error) {
        return this.store.change((state) => {
          const saved = getPull(state, id);
          if (saved.checkedAt <= startedAt) saved.refreshError = messageOf(error);
          return saved;
        });
      }
    }));
  }

  archive(id: string, archived: boolean): SavedPull {
    return this.store.change((state) => {
      const entry = getPull(state, id);
      entry.archivedAt = archived ? (entry.archivedAt ?? Date.now()) : null;
      return entry;
    });
  }

  setReviewed(id: string, reviewed: boolean): void {
    this.store.change((state) => { getPull(state, id).reviewed = reviewed; });
  }

  async openReview(id: string, paseo: PaseoApi, requireLatest = false): Promise<{ agentId: string }> {
    let pending = this.openingReviews.get(id);
    if (!pending) {
      pending = this.prepareReview(id, paseo).finally(() => this.openingReviews.delete(id));
      this.openingReviews.set(id, pending);
    }
    const { agentId, metadataError } = await pending;
    if (requireLatest && metadataError) throw metadataError;
    return { agentId };
  }

  private async prepareReview(id: string, paseo: PaseoApi) {
    const initial = this.store.read();
    const saved = getPull(initial, id);
    let current = saved;
    let metadataError: unknown;
    try {
      const check = await this.check(saved.pull.url, initial.reviewer);
      if (check.pull.id !== id) throw new Error("GitHub redirected this URL to a different pull request.");
      current = this.store.change((state) => putPull(state, check).entry);
    } catch (error) {
      metadataError = error;
    }
    const { pull } = current;
    const placement = await this.reviewPlacement(pull);
    const session = current.session;
    const samePlacement = session?.workspaceId === placement.id && session.headSha === pull.headSha;
    const cached = samePlacement ? (await paseo.agents.ref(session.agentId).refresh())?.agent : null;
    if (cached?.workspaceId === placement.id && !cached.archivedAt) {
      await this.applyReviewTitle(id, placement.id, paseo);
      this.markReviewReady(id, cached.id);
      return { agentId: cached.id, metadataError };
    }
    // A review status lookup may fail independently of the PR metadata. Only a successful
    // metadata refresh can start a review for a previously unseen head.
    if (metadataError) throw metadataError;
    const config = await this.agentConfig(paseo);
    const workspace = await this.openReviewWorkspace(placement, paseo);
    const brief = this.store.read().briefs.find((item) => item.id === id && item.updatedAt === pull.updatedAt);
    const title = reviewTitle(pull, brief?.text);
    if (!workspace.current()?.title || isGeneratedWorkspaceTitle(pull, workspace.name, brief?.text)) {
      if (workspace.name !== title) await workspace.setTitle(title);
    }
    const attempt = this.store.change((state) => {
      const entry = getPull(state, id);
      if (entry.pull.headSha !== pull.headSha) throw new Error("The PR revision changed. Open it again to review its current head.");
      const existing = entry.session;
      if (existing?.workspaceId === workspace.id && !existing.ready && !cached && existing.headSha === pull.headSha) return existing;
      const fresh = { headSha: pull.headSha, agentId: randomUUID(), workspaceId: workspace.id, ready: false };
      entry.session = fresh;
      return fresh;
    });
    try {
      await workspace.agents.create({
        agentId: attempt.agentId,
        idempotencyKey: `pr-dashboard-review-${attempt.agentId}`,
        title,
        config,
        metadata: { [reviewMetadataKey]: pull.id },
        prompt: reviewPrompt(pull, initial.reviewer),
      });
    } catch (error) {
      const snapshot = await paseo.agents.ref(attempt.agentId).refresh().catch(() => undefined);
      if (snapshot?.agent?.workspaceId !== workspace.id || snapshot.agent.archivedAt) {
        if (snapshot !== undefined) this.store.change((state) => {
          const entry = getPull(state, id);
          if (entry.session?.agentId === attempt.agentId) entry.session = session?.ready ? session : null;
        });
        throw error;
      }
    }
    this.markReviewReady(id, attempt.agentId);
    return { agentId: attempt.agentId };
  }

  private markReviewReady(id: string, agentId: string): void {
    this.store.change((state) => {
      const entry = getPull(state, id);
      if (entry.session?.agentId === agentId) entry.session.ready = true;
    });
  }

  saveRule(input: { id?: string | undefined; name: string; prompt: string }): RuleSummary {
    return this.store.change((state) => {
      if (input.id) {
        const rule = getRule(state, input.id);
        if (rule.run?.status === "running") throw new Error("Wait for this rule run to finish before editing it.");
        rule.name = input.name;
        rule.prompt = input.prompt;
        return publicRule(rule);
      }
      const rule: RuleRecord = { id: randomUUID(), name: input.name, prompt: input.prompt, run: null };
      state.rules.push(rule);
      return publicRule(rule);
    });
  }

  deleteRule(id: string): void {
    this.store.change((state) => {
      const rule = getRule(state, id);
      if (rule.run?.status === "running") throw new Error("Wait for this rule run to finish before deleting it.");
      state.rules = state.rules.filter((entry) => entry.id !== id);
    });
  }

  async runRule(id: string, paseo: PaseoApi) {
    const { rule, agentId, started } = this.store.change((state) => {
      const rule = getRule(state, id);
      if (rule.run?.status === "running" && Date.now() - rule.run.startedAt <= runTimeout) {
        return { rule, agentId: rule.run.agentId, started: false };
      }
      const agentId = randomUUID();
      rule.run = {
        agentId, status: "running", startedAt: Date.now(), finishedAt: null,
        matched: 0, added: 0, message: null, searches: 0, inspections: 0, candidates: [], attempted: [], failure: null,
      };
      return { rule, agentId, started: true };
    });
    if (!started) return { agentId };

    try {
      const agent = {
        agentId,
        idempotencyKey: `pr-dashboard-rule-${agentId}`,
        config: await this.agentConfig(paseo, [searchToolName, inspectToolName, collectToolName]),
        title: `Discover PRs · ${rule.name}`,
        metadata: { [ruleMetadataKey]: id },
        prompt: rulePrompt(rule, new Date().toLocaleDateString("sv-SE"), this.store.read().reviewer),
      };
      const workspace = await this.workspace(paseo);
      await workspace.agents.create(agent);
      return { agentId };
    } catch (error) {
      this.failRule(id, agentId, messageOf(error));
      throw error;
    }
  }

  acceptsTools(id: string, agentId: string): boolean {
    return this.store.read().rules.some((rule) => rule.id === id && rule.run?.agentId === agentId && rule.run.status === "running");
  }

  private activeRun(id: string, agentId: string, rules = this.store.read().rules) {
    const rule = rules.find((entry) => entry.id === id);
    if (!rule || rule.run?.agentId !== agentId || rule.run.status !== "running") throw new Error("This rule run is no longer active.");
    return { rule, run: rule.run };
  }

  failRule(id: string, agentId: string, message: string): void {
    if (!this.acceptsTools(id, agentId)) return;
    this.store.change((state) => {
      const rule = state.rules.find((entry) => entry.id === id);
      if (rule?.run?.agentId === agentId && rule.run.status === "running") {
        Object.assign(rule.run, { status: rule.run.matched ? "partial" : "failed", message, finishedAt: Date.now(), candidates: [] });
      }
    });
  }

  async searchForRule(id: string, agentId: string, query: string, page: number) {
    this.store.change(({ rules }) => {
      const { run } = this.activeRun(id, agentId, rules);
      if (run.searches >= ruleSearchLimit) throw new Error("This rule run reached its GitHub search limit.");
      run.searches += 1;
    });
    const result = await this.github.search(query, page);
    return this.store.change((state) => {
      const { run } = this.activeRun(id, agentId, state.rules);
      const candidates = new Map(run.candidates.map((candidate) => [candidate.id, candidate]));
      for (const { id, url } of result.pulls) candidates.set(id, { id, url });
      run.candidates = [...candidates.values()];
      const saved = new Map(state.pulls.map((entry) => [entry.pull.id, entry.archivedAt === null ? "inbox" : "archive"]));
      return { ...result, pulls: result.pulls.map((pull) => ({ ...pull, trackedIn: saved.get(pull.id) ?? null })) };
    });
  }

  private candidates(id: string, agentId: string, ids: string[], rules?: RuleRecord[]) {
    const { run } = this.activeRun(id, agentId, rules);
    return [...new Set(ids)].map((id) => {
      const candidate = run.candidates.find((entry) => entry.id === id);
      if (!candidate) throw new Error("Choose a pull request ID returned by this rule run's search tool.");
      return candidate;
    });
  }

  private async checkCandidates(candidates: Array<{ id: string; url: string }>, login: string | null) {
    const results = [];
    for (let index = 0; index < candidates.length; index += fetchConcurrency) {
      const batch = candidates.slice(index, index + fetchConcurrency);
      results.push(...await Promise.all(batch.map(async ({ id, url }) => {
        try {
          const check = await this.check(url, login);
          if (check.pull.id !== id) throw new Error("GitHub redirected this URL to a different pull request.");
          return { id, check } as const;
        } catch (error) {
          return { id, error: messageOf(error) } as const;
        }
      })));
    }
    return results;
  }

  async inspectForRule(id: string, agentId: string, ids: string[], login?: string) {
    const candidates = this.store.change(({ rules }) => {
      const { run } = this.activeRun(id, agentId, rules);
      const candidates = this.candidates(id, agentId, ids, rules);
      if (run.inspections + candidates.length > ruleImportLimit) throw new Error("This rule run reached its PR inspection limit.");
      run.inspections += candidates.length;
      return candidates;
    });
    return this.checkCandidates(candidates, login ?? this.store.read().reviewer);
  }

  async collectForRule(id: string, agentId: string, ids: string[], summary: string, finish = true) {
    const initial = this.store.read();
    const { run: current } = this.activeRun(id, agentId, initial.rules);
    const candidates = this.candidates(id, agentId, ids, initial.rules).filter((candidate) => !current.attempted.includes(candidate.id));
    if (current.attempted.length + candidates.length > ruleRunImportLimit) throw new Error(`Collect up to ${ruleRunImportLimit} pull requests per run.`);
    const results = await this.checkCandidates(candidates, initial.reviewer);
    return this.store.change((state) => {
      const { rule, run } = this.activeRun(id, agentId, state.rules);
      const pending = results.filter((result) => !run.attempted.includes(result.id));
      if (run.attempted.length + pending.length > ruleRunImportLimit) throw new Error(`Collect up to ${ruleRunImportLimit} pull requests per run.`);
      const errors: string[] = [];
      for (const result of pending) {
        run.attempted.push(result.id);
        if (result.check) {
          if (putPull(state, result.check, rule.name).added) run.added += 1;
          run.matched += 1;
        } else {
          errors.push(result.error);
        }
      }
      run.failure ??= errors[0] ?? null;
      const failed = run.attempted.length - run.matched;
      run.message = [summary.trim(), failed ? `${failed} could not be loaded. ${run.failure ?? ""}` : ""].filter(Boolean).join("\n");
      if (finish) {
        run.status = failed === 0 ? "complete" : run.matched ? "partial" : "failed";
        run.finishedAt = Date.now();
        run.candidates = [];
      }
      return { matched: run.matched, added: run.added, finished: finish, errors };
    });
  }
}

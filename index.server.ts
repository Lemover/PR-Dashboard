import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { defineAgentTool } from "@getpaseo/plugin/server";
import type { AgentToolContext, PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";

import {
  agentModelsRpc, archiveRpc, boardRpc, briefBatchSize, briefsRpc, deleteRuleRpc, discoverReviewsRpc, discoverVisibilityRpc, githubDiscoverPageSize,
  githubUser, openReviewRpc, refreshRpc, reviewerRpc, ruleImportLimit, runRuleRpc, saveRuleRpc, searchInput, searchRpc, setAgentModelRpc,
  setAgentThinkingRpc, setReviewedRpc, trackRpc,
} from "./shared/contracts";
import { Briefs, briefMetadataKey, briefToolName } from "./server/briefs";
import { Dashboard } from "./server/dashboard";
import { github } from "./server/github";
import { collectToolName, inspectToolName, reviewBriefToolName, reviewMetadataKey, ruleMetadataKey, searchToolName } from "./server/prompts";
import { BoardStore } from "./server/store";

function ruleIdOf(metadata: Readonly<Record<string, unknown>>): string | undefined {
  const id = metadata[ruleMetadataKey];
  return typeof id === "string" ? id : undefined;
}

function ruleOf({ agent }: AgentToolContext): string {
  const id = ruleIdOf(agent.metadata);
  if (!id) throw new Error("This tool is only available during a PR Dashboard discovery rule.");
  return id;
}

function toolResult(result: unknown) {
  return { text: JSON.stringify(result), structuredContent: result };
}

export default function contribute(server: PluginServerContext) {
  const githubApi = github();
  const store = new BoardStore();
  const dashboard = new Dashboard(store, githubApi, async () => {
    const directory = join(homedir(), "work", "prissue");
    await mkdir(directory, { recursive: true, mode: 0o700 });
    return directory;
  });
  const briefs = new Briefs(store, dashboard);

  server.handle(boardRpc, () => {
    briefs.expire();
    return dashboard.board();
  });
  server.handle(briefsRpc, async ({ pulls, retry }, { paseo }) => {
    await briefs.start(pulls, retry, paseo);
    return {};
  });
  server.handle(reviewerRpc, ({ username }) => {
    dashboard.setReviewer(username);
    return {};
  });
  server.handle(agentModelsRpc, (_, { paseo }) => dashboard.listAgentModels(paseo));
  server.handle(setAgentModelRpc, async ({ modelId }, { paseo }) => {
    await dashboard.setAgentModel(modelId, paseo);
    return {};
  });
  server.handle(setAgentThinkingRpc, async ({ modelId, thinkingOptionId }, { paseo }) => {
    await dashboard.setAgentThinking(modelId, thinkingOptionId, paseo);
    return {};
  });
  server.handle(searchRpc, ({ query, page }) => githubApi.search(query, page, githubDiscoverPageSize));
  server.handle(discoverReviewsRpc, ({ pulls, reviewer }) => dashboard.discoverReviews(pulls, reviewer));
  server.handle(discoverVisibilityRpc, ({ id, hidden }) => {
    dashboard.setDiscoverHidden(id, hidden);
    return {};
  });
  server.handle(trackRpc, ({ url, source }) => dashboard.track(url, source));
  server.handle(refreshRpc, ({ ids }) => dashboard.refresh(ids));
  server.handle(archiveRpc, ({ id, archived }) => dashboard.archive(id, archived));
  server.handle(setReviewedRpc, ({ id, reviewed }) => {
    dashboard.setReviewed(id, reviewed);
    return {};
  });
  server.handle(openReviewRpc, ({ id, requireLatest }, { paseo }) => dashboard.openReview(id, paseo, requireLatest));
  server.handle(saveRuleRpc, (input) => dashboard.saveRule(input));
  server.handle(deleteRuleRpc, ({ id }) => {
    dashboard.deleteRule(id);
    return {};
  });
  server.handle(runRuleRpc, ({ id }, { paseo }) => dashboard.runRule(id, paseo));

  const candidateId = z.string().min(1).max(100);
  const briefTool = defineAgentTool({
    name: briefToolName,
    title: "Save Chinese pull request introductions",
    description: "Save the generated Simplified Chinese introductions for the pull request IDs in the task.",
    input: z.object({ briefs: z.array(z.object({ id: candidateId, text: z.string().trim().min(1).max(380) })).max(briefBatchSize) }),
    async execute(input, { agent }) {
      return toolResult({ saved: briefs.finish(agent.id, input.briefs) });
    },
  });
  const reviewBriefTool = defineAgentTool({
    name: reviewBriefToolName,
    title: "Save the current review's Chinese PR introduction",
    description: "Publish a short Chinese introduction for the pull request this session was opened to review.",
    input: z.object({ text: z.string().trim().min(1).max(380) }),
    async execute({ text }, { agent, paseo }) {
      const id = agent.metadata[reviewMetadataKey];
      const saved = typeof id === "string" && briefs.saveFromReview(id, agent.id, text);
      if (saved && agent.workspaceId && typeof id === "string") await dashboard.applyReviewTitle(id, agent.workspaceId, paseo);
      return toolResult({ saved });
    },
  });
  const tools = [
    defineAgentTool({
      name: searchToolName,
      title: "Find GitHub PR candidates",
      description: "Search GitHub pull requests using qualifiers. Returns one page of candidates with IDs, descriptions, and inbox or archive status.",
      input: searchInput.extend({ page: searchInput.shape.page.default(1) }),
      async execute({ query, page }, context) {
        return toolResult(await dashboard.searchForRule(ruleOf(context), context.agent.id, query, page));
      },
    }),
    defineAgentTool({
      name: inspectToolName,
      title: "Check a PR candidate's review status",
      description: "Read GitHub metadata and the specified user's review status for up to four candidates from this run's search results. Omit reviewer to use the dashboard review identity.",
      input: z.object({ ids: z.array(candidateId).min(1).max(4), reviewer: githubUser.optional() }),
      async execute({ ids, reviewer }, context) {
        return toolResult(await dashboard.inspectForRule(ruleOf(context), context.agent.id, ids, reviewer));
      },
    }),
    defineAgentTool({
      name: collectToolName,
      title: "Save matching PRs to the dashboard",
      description: "Collect the chosen candidates from this run's search results. Set finish to false to collect another batch, or finish with an empty list when there are no new matches.",
      input: z.object({ ids: z.array(candidateId).max(ruleImportLimit), summary: z.string().trim().min(1).max(1000), finish: z.boolean().default(true) }),
      async execute({ ids, summary, finish }, context) {
        return toolResult(await dashboard.collectForRule(ruleOf(context), context.agent.id, ids, summary, finish));
      },
    }),
  ];

  const removeOpenHook = server.addHook("agent.open.before", async ({ request }) => {
    if (request.purpose !== "interactive" || !request.capabilities.tools) return;
    if (typeof request.metadata[reviewMetadataKey] === "string" && !request.capabilities.disabledTools.includes(reviewBriefToolName)) {
      return { ...request, tools: [...request.tools, reviewBriefTool] };
    }
    if (request.metadata[briefMetadataKey] === true && !request.capabilities.disabledTools.includes(briefToolName) && briefs.hasWork(request.agentId)) {
      return { ...request, tools: [...request.tools, briefTool] };
    }
    const id = ruleIdOf(request.metadata);
    if (!id || !dashboard.acceptsTools(id, request.agentId)) return;
    const enabled = tools.filter((tool) => !request.capabilities.disabledTools.includes(tool.name));
    return { ...request, tools: [...request.tools, ...enabled] };
  });
  const removeTurnHook = server.addHook("agent.turn.after", async ({ agent, outcome }) => {
    if (agent.metadata[briefMetadataKey] === true) {
      briefs.finish(agent.id, []);
      return;
    }
    const id = ruleIdOf(agent.metadata);
    if (!id) return;
    const reason = outcome.kind === "failed" ? outcome.error.message : outcome.kind === "canceled" ? outcome.reason : "The agent finished without submitting a selection. Open the session for details.";
    dashboard.failRule(id, agent.id, reason.slice(0, 350));
  });

  return () => {
    removeOpenHook();
    removeTurnHook();
    store.close();
  };
}

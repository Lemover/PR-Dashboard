import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const githubUser = z.string().trim().transform((value) => value.replace(/^@/u, ""))
  .pipe(z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,38}$/u, "Enter a GitHub username."));
export const ruleSearchLimit = 8;
export const ruleImportLimit = 20;
export const ruleRunImportLimit = 100;
export const githubSearchPageSize = 20;
export const githubDiscoverPageSize = 100;
export const githubSearchResultLimit = 1000;
export const briefBatchSize = 20;
export const prState = z.enum(["open", "draft", "closed", "merged"]);
export const reviewDecision = z.enum(["none", "commented", "approved", "changes-requested", "dismissed"]);
export const headSha = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u);
export const prSummary = z.object({
  id: z.string().min(1),
  url: z.string().url(),
  repository: z.string(),
  number: z.number().int().positive(),
  title: z.string(),
  excerpt: z.string(),
  author: z.string().nullable(),
  state: prState,
  labels: z.array(z.string()),
  updatedAt: z.string(),
  commentCount: z.number().int().nonnegative().optional(),
});
export const prDetails = prSummary.extend({
  headSha,
  baseBranch: z.string(),
  headBranch: z.string(),
  reviewRequested: z.boolean(),
});
export const briefSource = prSummary.pick({ id: true, url: true, updatedAt: true }).extend({
  id: z.string().min(1).max(100), url: z.string().max(500).url(),
});
export const briefSummary = z.object({
  id: z.string(), updatedAt: z.string(), status: z.enum(["pending", "ready", "failed", "review-required"]), text: z.string().nullable(),
});
export const personalReview = z.object({
  decision: reviewDecision,
  commit: headSha.nullable(),
  submittedAt: z.string().nullable(),
});
export const savedPull = z.object({
  pull: prDetails,
  review: personalReview.nullable(),
  reviewed: z.boolean().default(false),
  sources: z.array(z.string()),
  trackedAt: z.number(),
  checkedAt: z.number(),
  checkedFor: z.string().nullable().default(null),
  archivedAt: z.number().nullable(),
  refreshError: z.string().nullable(),
  session: z.object({ headSha, agentId: z.uuid(), workspaceId: z.string().optional(), ready: z.boolean() }).nullable(),
});
export const runSummary = z.object({
  agentId: z.uuid(),
  status: z.enum(["running", "complete", "partial", "failed"]),
  startedAt: z.number(),
  finishedAt: z.number().nullable(),
  matched: z.number().int().nonnegative(),
  added: z.number().int().nonnegative(),
  message: z.string().nullable(),
});
const ruleFields = {
  name: z.string().trim().min(1).max(80),
  prompt: z.string().trim().min(1).max(5000),
};
export const ruleSummary = z.object({ id: z.uuid(), ...ruleFields, run: runSummary.nullable() });
export const searchInput = z.object({
  query: z.string().trim().max(240),
  page: z.number().int().min(1).max(Math.ceil(githubSearchResultLimit / githubSearchPageSize)),
});
export const searchResult = z.object({
  pulls: z.array(prSummary),
  total: z.number().int().nonnegative(),
  hasNext: z.boolean(),
  incomplete: z.boolean(),
});

export type PullDetails = z.infer<typeof prDetails>;
export type PersonalReview = z.infer<typeof personalReview>;
export type SavedPull = z.infer<typeof savedPull>;
export type PullSummary = z.infer<typeof prSummary>;
export type RuleSummary = z.infer<typeof ruleSummary>;
export type RunSummary = z.infer<typeof runSummary>;
export type SearchResult = z.infer<typeof searchResult>;
export type BriefSource = z.infer<typeof briefSource>;
export type BriefSummary = z.infer<typeof briefSummary>;

const pullId = z.string().min(1).max(100);
export const hiddenPullIds = z.array(pullId).default([]);
const agentOptionId = z.string().min(1);
export const agentOptionSelection = agentOptionId.nullable().default(null);
const agentOption = z.object({ id: agentOptionId, label: z.string() });
const agentModel = agentOption.extend({ thinkingOptions: z.array(agentOption).default([]) });
const agentModels = z.object({ models: z.array(agentModel), defaultModel: agentModel });
export type AgentModels = z.infer<typeof agentModels>;
const board = z.object({
  reviewer: githubUser.nullable(), agentModelId: agentOptionSelection, agentThinkingOptionId: agentOptionSelection,
  pulls: z.array(savedPull), rules: z.array(ruleSummary), briefs: z.array(briefSummary), hiddenPullIds,
});
export type Board = z.infer<typeof board>;
const empty = z.object({});
const agentLink = z.object({ agentId: z.uuid() });
const urlInput = z.string().trim().min(1).max(500);
const discoverReviewSource = z.object({ id: pullId, url: urlInput, commentCount: prSummary.shape.commentCount });
const discoverReview = z.object({ id: pullId, review: personalReview.nullable(), error: z.string().nullable() });
export type DiscoverReviewSource = z.infer<typeof discoverReviewSource>;
export type DiscoverReview = z.infer<typeof discoverReview>;

export const boardRpc = defineRpc({ name: "board.read", input: empty, output: board });
export const reviewerRpc = defineRpc({ name: "board.reviewer", input: z.object({ username: githubUser }), output: empty });
export const agentModelsRpc = defineRpc({ name: "agent.models", input: empty, output: agentModels });
export const setAgentModelRpc = defineRpc({
  name: "board.agent-model",
  input: z.object({ modelId: agentOptionId.nullable() }),
  output: empty,
});
export const setAgentThinkingRpc = defineRpc({
  name: "board.agent-thinking",
  input: z.object({ modelId: agentOptionId, thinkingOptionId: agentOptionId.nullable() }),
  output: empty,
});
export const briefsRpc = defineRpc({
  name: "briefs.request",
  input: z.object({ pulls: z.array(briefSource).min(1).max(briefBatchSize), retry: z.boolean().default(false) }),
  output: empty,
});
export const searchRpc = defineRpc({
  name: "github.search",
  input: searchInput.extend({ page: searchInput.shape.page.max(Math.ceil(githubSearchResultLimit / githubDiscoverPageSize)) }),
  output: searchResult,
});
export const discoverReviewsRpc = defineRpc({
  name: "discover.reviews",
  input: z.object({ reviewer: githubUser, pulls: z.array(discoverReviewSource).min(1).max(3) }),
  output: z.array(discoverReview),
});
export const discoverVisibilityRpc = defineRpc({
  name: "discover.visibility",
  input: z.object({ id: pullId, hidden: z.boolean() }),
  output: empty,
});
export const trackRpc = defineRpc({
  name: "pull.track",
  input: z.object({ url: urlInput, source: z.enum(["Manual", "GitHub search"]) }),
  output: savedPull,
});
export const refreshRpc = defineRpc({
  name: "pull.refresh",
  input: z.object({ ids: z.array(pullId).min(1).max(3) }),
  output: z.array(savedPull),
});
export const archiveRpc = defineRpc({
  name: "pull.archive",
  input: z.object({ id: pullId, archived: z.boolean() }),
  output: savedPull,
});
export const setReviewedRpc = defineRpc({
  name: "pull.reviewed",
  input: z.object({ id: pullId, reviewed: z.boolean() }),
  output: empty,
});
export const openReviewRpc = defineRpc({
  name: "review.open",
  input: z.object({ id: pullId, requireLatest: z.boolean().optional() }),
  output: agentLink,
});
export const saveRuleRpc = defineRpc({
  name: "rule.save",
  input: z.object({ id: z.uuid().optional(), ...ruleFields }),
  output: ruleSummary,
});
export const deleteRuleRpc = defineRpc({ name: "rule.delete", input: z.object({ id: z.uuid() }), output: empty });
export const runRuleRpc = defineRpc({ name: "rule.run", input: z.object({ id: z.uuid() }), output: agentLink });

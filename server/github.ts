import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";

import { githubSearchPageSize, githubSearchResultLimit, headSha } from "../shared/contracts";
import type { PersonalReview, PullDetails, PullSummary, SearchResult } from "../shared/contracts";

const exec = promisify(execFile);
const mediaType = "Accept: application/vnd.github+json";
const version = "X-GitHub-Api-Version: 2022-11-28";

type Transport = "gh" | "curl";
type RateBucket = "core" | "search";
type Backoff = { until: number; error: GitHubError };
const backoffs = { gh: new Map<RateBucket | "all", Backoff>(), curl: new Map<RateBucket | "all", Backoff>() };
const requests = new Map<string, Promise<unknown>>();

async function throughProxy(command: string, args: string[], maxBuffer: number): Promise<string> {
  const options = {
    encoding: "utf8" as const, timeout: 15_000, maxBuffer,
    env: { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1", CLICOLOR_FORCE: "0" },
  };
  try {
    return (await exec("proxychains", ["-q", command, ...args], options)).stdout;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return (await exec(command, args, options)).stdout;
  }
}

function unpackResponse(body: string) {
  let status: string | undefined;
  const headers = new Map<string, string>();
  // curl can include headers from the proxy and redirects before the final response.
  while (body.startsWith("HTTP/")) {
    const separator = /\r?\n\r?\n/u.exec(body);
    if (!separator) break;
    const [line, ...fields] = body.slice(0, separator.index).split(/\r?\n/u);
    status = /^HTTP\/\S+ +(\d{3})\b/u.exec(line ?? "")?.[1];
    headers.clear();
    for (const field of fields) {
      const colon = field.indexOf(":");
      if (colon > 0) headers.set(field.slice(0, colon).toLowerCase(), field.slice(colon + 1).trim());
    }
    body = body.slice(separator.index + separator[0].length);
  }
  return { status, headers, body };
}

export class GitHubError extends Error {
  constructor(message: string, readonly status?: string) { super(message); }
}

function githubError(status?: string): GitHubError {
  const detail = status === "401" || status === "404"
    ? "Check the PR URL and the daemon host's GitHub CLI authentication and repository access."
    : status === "403"
      ? "Check GitHub repository access and any required organization SSO authorization."
      : status === "422"
        ? "Check the GitHub search qualifiers and repository names."
        : "Check the daemon host's GitHub connectivity.";
  return new GitHubError(`GitHub request failed${status ? ` (HTTP ${status})` : ""}. ${detail}`, status);
}

export type GitHubRequest = (endpoint: string) => Promise<unknown>;

function responseError(status: string | undefined, headers: Map<string, string>, message: string, transport: Transport, bucket: RateBucket) {
  if (status !== "403" && status !== "429") return githubError(status);
  const exhausted = headers.get("x-ratelimit-remaining") === "0";
  const retryHeader = headers.get("retry-after");
  const secondary = /secondary rate limit|abuse detection/iu.test(message);
  if (!exhausted && !retryHeader && !/rate limit/iu.test(message) && status !== "429") return githubError(status);

  const now = Date.now();
  const seconds = Number(retryHeader);
  const retryAfter = Number.isFinite(seconds) ? now + seconds * 1000 : Date.parse(retryHeader ?? "");
  const reset = exhausted ? Number(headers.get("x-ratelimit-reset")) * 1000 : 0;
  const retryTimes = [retryAfter, reset].filter((time) => time >= now && Number.isFinite(new Date(time + 1000).getTime()));
  const until = retryTimes.length ? Math.max(...retryTimes) + 1000 : now + 60_000;
  const scope = exhausted && !secondary && !retryHeader ? bucket : "all";
  const resource = scope === "search" ? " search" : "";
  const identity = transport === "gh" ? "Authenticated" : "Anonymous";
  const login = transport === "curl" ? " Run gh auth login on the Paseo daemon host to use your authenticated quota." : "";
  const error = new GitHubError(`GitHub request failed (HTTP ${status}). ${identity}${resource} API rate limit reached. Retry after ${new Date(until).toISOString()}.${login}`, status);
  const previous = backoffs[transport].get(scope);
  if (!previous || previous.until < until) backoffs[transport].set(scope, { until, error });
  return error;
}

async function requestVia(transport: Transport, endpoint: string): Promise<unknown> {
  const bucket = endpoint.startsWith("search/") ? "search" : "core";
  for (const scope of ["all", bucket] as const) {
    const backoff = backoffs[transport].get(scope);
    if (backoff && backoff.until > Date.now()) throw backoff.error;
  }

  const args = transport === "gh" ? [
    "api", "--hostname", "github.com", "--method", "GET", "--include", "-H", mediaType, "-H", version, endpoint,
  ] : [
    "--disable", "--silent", "--show-error", "--include", "--location",
    "--proto", "=https", "--proto-redir", "=https", "--connect-timeout", "6", "--max-time", "12",
    "-H", mediaType, "-H", version, "-H", "User-Agent: Paseo-PR-Dashboard", `https://api.github.com/${endpoint}`,
  ];
  let raw: string;
  let failure: { stdout?: string; stderr?: string } | undefined;
  try {
    // A search page can include up to 100 full PR descriptions before excerpts are extracted.
    raw = await throughProxy(transport, args, (bucket === "search" ? 16 : 4) * 1024 * 1024);
  } catch (error) {
    failure = error as typeof failure;
    raw = failure?.stdout ?? "";
  }
  const { status, headers, body } = unpackResponse(raw);
  if (status && Number(status) >= 400) throw responseError(status, headers, body, transport, bucket);
  if (failure) {
    const message = failure.stderr ?? "";
    const errorStatus = /\bHTTP (\d{3})\b/u.exec(message)?.[1];
    throw responseError(errorStatus, headers, message, transport, bucket);
  }
  try { return JSON.parse(body) as unknown; } catch { throw githubError(); }
}

async function loadGitHub(endpoint: string): Promise<unknown> {
  try {
    return await requestVia("gh", endpoint);
  } catch (error) {
    const status = error instanceof GitHubError ? error.status : undefined;
    if (status && status !== "401" && status !== "404") throw error;
    return requestVia("curl", endpoint);
  }
}

export const requestGitHub: GitHubRequest = (endpoint) => {
  const existing = requests.get(endpoint);
  if (existing) return existing;
  const pending = loadGitHub(endpoint).finally(() => requests.delete(endpoint));
  requests.set(endpoint, pending);
  return pending;
};

export function pullAddress(value: string) {
  const invalid = "Enter a GitHub pull request URL, for example https://github.com/owner/repo/pull/123.";
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error(invalid);
  }
  const path = /^\/([a-zA-Z0-9-]+)\/([a-zA-Z0-9_.-]+)\/pull\/([1-9]\d*)(?:\/(?:files|commits|checks|changes))?\/?$/u.exec(url.pathname);
  if (url.origin !== "https://github.com" || url.username || url.password || !path || !Number.isSafeInteger(Number(path[3]))) {
    throw new Error(invalid);
  }
  const repository = `${path[1]}/${path[2]}`;
  const number = Number(path[3]);
  return { repository, number, url: `https://github.com/${repository}/pull/${number}`, endpoint: `repos/${repository}/pulls/${number}` };
}

const account = z.object({ login: z.string() });
const issue = z.object({
  node_id: z.string(),
  html_url: z.string(),
  title: z.string(),
  body: z.string().nullable(),
  user: account.nullable(),
  state: z.enum(["open", "closed"]),
  draft: z.boolean().optional(),
  labels: z.array(z.object({ name: z.string() })),
  updated_at: z.string(),
  comments: z.number().int().nonnegative().optional(),
});
const apiPull = issue.extend({
  merged_at: z.string().nullable(),
  head: z.object({ sha: headSha, ref: z.string() }),
  base: z.object({ ref: z.string(), repo: z.object({ private: z.boolean().optional(), visibility: z.string().optional() }).nullish() }),
  requested_reviewers: z.array(account),
});
const apiSearch = z.object({
  items: z.array(issue.extend({ pull_request: z.object({ merged_at: z.string().nullish() }) })),
  total_count: z.number().int().nonnegative(),
  incomplete_results: z.boolean(),
});
const apiReview = z.object({
  user: account.nullable(),
  state: z.string(),
  commit_id: headSha.nullish(),
  submitted_at: z.string().nullish(),
});
const apiComment = z.object({ user: account.nullable(), created_at: z.string() });
export type GitHubReview = z.infer<typeof apiReview>;

function summary(item: z.infer<typeof issue>, merged: boolean): PullSummary {
  const address = pullAddress(item.html_url);
  return {
    id: item.node_id,
    url: address.url,
    repository: address.repository,
    number: address.number,
    title: item.title,
    excerpt: (item.body ?? "").replace(/<!--[^]*?-->/gu, "").replace(/\s+/gu, " ").trim().slice(0, 700),
    author: item.user?.login ?? null,
    state: merged ? "merged" : item.state === "open" && item.draft ? "draft" : item.state,
    labels: item.labels.map((label) => label.name),
    updatedAt: item.updated_at,
    commentCount: item.comments,
  };
}

// GitHub lists reviews chronologically. A comment does not replace the last review decision.
export function summarizeReviews(reviews: GitHubReview[], login: string): PersonalReview {
  const mine = reviews.filter((review) => review.user?.login.toLowerCase() === login.toLowerCase() && review.submitted_at && review.state !== "PENDING");
  const decisions = { APPROVED: "approved", CHANGES_REQUESTED: "changes-requested", DISMISSED: "dismissed" } as const;
  const hasDecision = (state: string): state is keyof typeof decisions => Object.hasOwn(decisions, state);
  const verdict = mine.findLast((review) => hasDecision(review.state));
  const shown = verdict ?? mine.at(-1);
  return {
    decision: verdict && hasDecision(verdict.state) ? decisions[verdict.state] : shown ? "commented" : "none",
    commit: shown?.commit_id ?? null,
    submittedAt: shown?.submitted_at ?? null,
  };
}

export function github(request: GitHubRequest = requestGitHub) {
  return {
    async search(query: string, page: number, pageSize = githubSearchPageSize): Promise<SearchResult> {
      const params = new URLSearchParams({
        q: `is:pr ${query}`.trim(), sort: "updated", order: "desc", per_page: String(pageSize), page: String(page),
      });
      const result = apiSearch.parse(await request(`search/issues?${params}`));
      return {
        pulls: result.items.map((item) => summary(item, Boolean(item.pull_request.merged_at))),
        total: result.total_count,
        hasNext: result.items.length > 0 && page * pageSize < Math.min(githubSearchResultLimit, result.total_count),
        incomplete: result.incomplete_results || result.total_count > githubSearchResultLimit,
      };
    },
    async pull(url: string, login: string | null = null, scope: "all" | "public" = "all"): Promise<PullDetails> {
      const item = apiPull.parse(await request(pullAddress(url).endpoint));
      const repo = item.base.repo;
      if (scope === "public" && (repo?.private !== false || (repo.visibility !== undefined && repo.visibility !== "public"))) {
        throw new GitHubError("Automatic summaries require a public base repository.", "404");
      }
      return {
        ...summary(item, item.merged_at !== null),
        headSha: item.head.sha,
        baseBranch: item.base.ref,
        headBranch: item.head.ref,
        reviewRequested: login !== null && item.requested_reviewers.some((user) => user.login.toLowerCase() === login.toLowerCase()),
      };
    },
    async reviews(url: string, login: string): Promise<PersonalReview> {
      const { endpoint } = pullAddress(url);
      const reviews: GitHubReview[] = [];
      for (let page = 1; page <= 30; page += 1) {
        const batch = z.array(apiReview).parse(await request(`${endpoint}/reviews?per_page=100&page=${page}`));
        reviews.push(...batch);
        if (batch.length < 100) return summarizeReviews(reviews, login);
      }
      throw new Error("The PR has too many reviews to confirm your personal review status.");
    },
    async conversationCommentAt(url: string, login: string): Promise<string | null> {
      const { repository, number } = pullAddress(url);
      const reviewer = login.toLowerCase();
      for (let page = 1; page <= 30; page += 1) {
        const batch = z.array(apiComment).parse(await request(`repos/${repository}/issues/${number}/comments?per_page=100&page=${page}`));
        const comment = batch.find(({ user }) => user?.login.toLowerCase() === reviewer);
        if (comment) return comment.created_at;
        if (batch.length < 100) return null;
      }
      throw new Error("The PR has too many conversation comments to confirm your participation.");
    },
  };
}

export type GitHub = ReturnType<typeof github>;

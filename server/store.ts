import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";

import { agentOptionSelection, briefSummary, githubUser, hiddenPullIds, ruleSummary, runSummary, savedPull } from "../shared/contracts";
import type { Board, PersonalReview, PullDetails, RuleSummary, SavedPull } from "../shared/contracts";

const runRecord = runSummary.extend({
  searches: z.number().int().nonnegative(),
  inspections: z.number().int().nonnegative(),
  candidates: z.array(z.object({ id: z.string(), url: z.string() })),
  attempted: z.array(z.string()).default([]),
  failure: z.string().nullable().default(null),
});

const ruleRecord = ruleSummary.extend({
  run: runRecord.nullable(),
});

const storedBrief = briefSummary.extend({ agentId: z.uuid(), startedAt: z.number() });
const stateSchema = z.object({
  reviewer: githubUser.nullable().default(null), agentModelId: agentOptionSelection, agentThinkingOptionId: agentOptionSelection,
  pulls: z.array(savedPull), rules: z.array(ruleRecord), briefs: z.array(storedBrief).default([]), hiddenPullIds,
});
export type RuleRecord = z.infer<typeof ruleRecord>;
export type RunRecord = z.infer<typeof runRecord>;
type State = z.infer<typeof stateSchema>;

export interface PullCheck {
  pull: PullDetails;
  review: PersonalReview | null;
  refreshError: string | null;
  checkedAt: number;
  checkedFor: string | null;
}

export function dashboardDataDirectory(): string {
  return join(process.env["PASEO_HOME"] || join(homedir(), ".paseo"), "plugin-data", "pr-dashboard");
}

export function putPull(state: State, check: PullCheck, source?: string) {
  const existing = state.pulls.find((entry) => entry.pull.id === check.pull.id);
  if (existing) {
    if (check.checkedAt >= existing.checkedAt) Object.assign(existing, check);
    if (source && !existing.sources.includes(source)) existing.sources.push(source);
    return { entry: existing, added: false };
  }

  const entry: SavedPull = {
    ...check,
    reviewed: false,
    sources: source ? [source] : [],
    trackedAt: Date.now(),
    archivedAt: null,
    session: null,
  };
  state.pulls.push(entry);
  return { entry, added: true };
}

export function getPull(state: State, id: string): SavedPull {
  const entry = state.pulls.find((saved) => saved.pull.id === id);
  if (!entry) throw new Error("This pull request is no longer on the dashboard.");
  return entry;
}

export function getRule(state: State, id: string): RuleRecord {
  const rule = state.rules.find((entry) => entry.id === id);
  if (!rule) throw new Error("This discovery rule no longer exists.");
  return rule;
}

export function publicRule(rule: RuleRecord): RuleSummary {
  return ruleSummary.parse(rule);
}

export class BoardStore {
  private readonly db: DatabaseSync;

  constructor(path?: string) {
    if (!path) {
      const directory = dashboardDataDirectory();
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      path = join(directory, "board.sqlite3");
    }
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS board (id INTEGER PRIMARY KEY CHECK (id = 1), content TEXT NOT NULL);
      INSERT OR IGNORE INTO board (id, content) VALUES (1, '{"pulls":[],"rules":[]}');
    `);
  }

  read(): State {
    const row = this.db.prepare("SELECT content FROM board WHERE id = 1").get();
    if (typeof row?.["content"] !== "string") throw new Error("The dashboard database is missing its board.");
    return stateSchema.parse(JSON.parse(row["content"]));
  }

  change<T>(update: (state: State) => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const state = this.read();
      const result = update(state);
      this.db.prepare("UPDATE board SET content = ? WHERE id = 1").run(JSON.stringify(state));
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  board(): Board {
    const { reviewer, agentModelId, agentThinkingOptionId, pulls, rules, briefs, hiddenPullIds } = this.read();
    return {
      reviewer,
      agentModelId,
      agentThinkingOptionId,
      pulls: pulls.map((entry) => {
        const checkedForReviewer = entry.checkedFor?.toLowerCase() === reviewer?.toLowerCase();
        if (reviewer && checkedForReviewer) return entry;
        return {
          ...entry, pull: { ...entry.pull, reviewRequested: false }, review: null,
          refreshError: checkedForReviewer ? entry.refreshError : null,
        };
      }),
      rules: rules.map(publicRule),
      briefs: briefs.map((item) => briefSummary.parse(item)),
      hiddenPullIds,
    };
  }

  close(): void {
    this.db.close();
  }
}

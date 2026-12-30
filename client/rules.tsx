import { useState } from "react";
import { Text, TextInput, View } from "react-native";

import type { RuleSummary, RunSummary } from "../shared/contracts";
import { Action, Empty } from "./controls";
import type { Styles, Theme } from "./styles";

type Draft = { id?: string; name: string; prompt: string };
const labels: Record<RunSummary["status"], string> = {
  running: "Searching…", complete: "Complete", partial: "Partial results", failed: "Failed",
};

export function Rules({ rules, reviewer, busy, styles, theme, onSave, onRun, onDelete, onOpen }: {
  rules: RuleSummary[];
  reviewer: string | null;
  busy: boolean;
  styles: Styles;
  theme: Theme;
  onSave: (input: Draft) => Promise<RuleSummary | undefined>;
  onRun: (id: string) => void;
  onDelete: (id: string) => void;
  onOpen: (agentId: string) => void;
}) {
  const [draft, setDraft] = useState<Draft>();
  const [confirm, setConfirm] = useState<string>();
  const muted = theme.colors.foregroundMuted;
  return (
    <>
      <View style={styles.row}>
        <Text style={styles.title} accessibilityRole="header">Discovery rules</Text>
        <View style={{ flex: 1 }} />
        <Action label="New rule" icon="Plus" variant="primary" styles={styles} disabled={busy || draft !== undefined} onPress={() => setDraft({ name: "", prompt: "" })} />
      </View>
      {draft && <View style={styles.card}>
        <Text style={styles.title}>{draft.id ? "Edit rule" : "New discovery rule"}</Text>
        <TextInput accessibilityLabel="Rule name" placeholder="Rule name" placeholderTextColor={muted} maxLength={80} style={styles.input}
          value={draft.name} onChangeText={(name) => setDraft({ ...draft, name })} />
        <TextInput accessibilityLabel="Rule prompt" placeholder={reviewer ? `Find open PRs requesting a review from ${reviewer}.` : "Find open PRs in owner/repo authored by a given user."} placeholderTextColor={muted}
          multiline maxLength={5000} style={[styles.input, styles.prompt]} value={draft.prompt} onChangeText={(prompt) => setDraft({ ...draft, prompt })} />
        <View style={styles.row}>
          <Action label="Save rule" variant="primary" styles={styles} disabled={busy || !draft.name.trim() || !draft.prompt.trim()}
            onPress={() => { void onSave(draft).then((saved) => { if (saved) setDraft(undefined); }); }} />
          <Action label="Cancel" variant="quiet" styles={styles} disabled={busy} onPress={() => setDraft(undefined)} />
        </View>
      </View>}
      {rules.length === 0 && !draft && <Empty title="No discovery rules yet" detail="Save a prompt to collect matching GitHub pull requests each time you run it." styles={styles} />}
      {rules.map((rule) => {
        const run = rule.run;
        const running = run?.status === "running";
        return <View key={rule.id} style={styles.card}>
          <Text style={styles.title}>{rule.name}</Text>
          <Text selectable style={styles.body}>{rule.prompt}</Text>
          {run && <View style={styles.stack}>
            <Text accessibilityLiveRegion="polite" style={[styles.meta, run.status === "failed" && { color: theme.colors.statusWarning }]}>
              {labels[run.status]} · {new Date(run.startedAt).toLocaleString()}{running && run.matched === 0 ? "" : ` · ${run.added} added · ${run.matched} matched`}
            </Text>
            {run.message && <Text selectable style={styles.meta}>{run.message}</Text>}
          </View>}
          <View style={[styles.row, styles.divider]}>
            <Action label="Run rule" icon="Play" variant="primary" styles={styles} disabled={busy || running} onPress={() => onRun(rule.id)} />
            {run && <Action label="Open run session" icon="ArrowUpRight" styles={styles} onPress={() => onOpen(run.agentId)} />}
            <Action label="Edit" styles={styles} disabled={busy || running || draft !== undefined} onPress={() => setDraft({ id: rule.id, name: rule.name, prompt: rule.prompt })} />
            {confirm === rule.id ? <>
              <Action label="Delete rule" styles={styles} disabled={busy || running} onPress={() => { onDelete(rule.id); setConfirm(undefined); }} />
              <Action label="Keep rule" variant="quiet" styles={styles} onPress={() => setConfirm(undefined)} />
            </> : <Action label="Delete" variant="quiet" styles={styles} disabled={busy || running} onPress={() => setConfirm(rule.id)} />}
          </View>
        </View>;
      })}
    </>
  );
}

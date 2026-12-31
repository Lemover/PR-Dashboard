import { useRpc } from "@getpaseo/plugin/client";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from "react-native";

import {
  agentModelsRpc, archiveRpc, boardRpc, briefBatchSize, briefsRpc, deleteRuleRpc, discoverVisibilityRpc, githubDiscoverPageSize,
  githubSearchResultLimit, githubUser, openReviewRpc, refreshRpc, reviewerRpc, runRuleRpc, saveRuleRpc, searchRpc, setAgentModelRpc,
  setAgentThinkingRpc, setReviewedRpc, trackRpc,
} from "../shared/contracts";
import type { AgentModels, Board, DiscoverReview, PullSummary, RuleSummary, SavedPull, SearchResult } from "../shared/contracts";
import { Action, Empty } from "./controls";
import { useDiscoverReviews } from "./discover-reviews";
import { discoverColumns, ExpandedPullLane, PullBoard, trackedColumns } from "./pull-board";
import type { Lane, ReviewEntry } from "./pull-board";
import { PullCard } from "./pull-card";
import { Rules } from "./rules";
import { dashboardStyles } from "./styles";

type Tab = "queue" | "discover" | "rules";
type BoardTab = Exclude<Tab, "rules">;
type ReviewFilter = "all" | "requested" | "unreviewed" | "reviewed" | "approved" | "changes-requested";
type StateFilter = "all" | PullSummary["state"];
const tabs: { id: Tab; label: string }[] = [
  { id: "queue", label: "Pull requests" }, { id: "discover", label: "Discover" }, { id: "rules", label: "Rules" },
];
const states: [StateFilter, string][] = [["all", "Any PR state"], ["open", "Open"], ["draft", "Draft"], ["merged", "Merged"], ["closed", "Closed"]];
const reviews: [ReviewFilter, string][] = [
  ["all", "Any review status"], ["requested", "Requested"], ["unreviewed", "Unreviewed"], ["reviewed", "Reviewed"],
  ["approved", "Approved"], ["changes-requested", "Changes requested"],
];
const userRoles = [
  ["involves", "Involves"], ["author", "Author"],
  ["review-requested", "Review requested"], ["reviewed-by", "Reviewed by"],
] as const;
type UserRole = typeof userRoles[number][0];

function matchesReview(entry: SavedPull, filter: ReviewFilter) {
  const decision = entry.review?.decision;
  switch (filter) {
    case "all": return true;
    case "requested": return entry.pull.reviewRequested;
    case "reviewed": return entry.reviewed;
    case "unreviewed": return !entry.reviewed;
    default: return decision === filter;
  }
}

export function DashboardScreen({ theme, host, navigation }: PluginScreenProps) {
  const styles = useMemo(() => dashboardStyles(theme), [theme]);
  const c = theme.colors;
  const read = useRpc(boardRpc);
  const requestBriefs = useRpc(briefsRpc);
  const search = useRpc(searchRpc);
  const setDiscoverHidden = useRpc(discoverVisibilityRpc);
  const track = useRpc(trackRpc);
  const setReviewed = useRpc(setReviewedRpc);
  const updateReviewer = useRpc(reviewerRpc);
  const readAgentModels = useRpc(agentModelsRpc);
  const updateAgentModel = useRpc(setAgentModelRpc);
  const updateAgentThinking = useRpc(setAgentThinkingRpc);
  const refresh = useRpc(refreshRpc);
  const archive = useRpc(archiveRpc);
  const review = useRpc(openReviewRpc);
  const runRule = useRpc(runRuleRpc);
  const saveRule = useRpc(saveRuleRpc);
  const deleteRule = useRpc(deleteRuleRpc);
  const [board, setBoard] = useState<Board>();
  const [tab, setTab] = useState<Tab>("queue");
  const [url, setUrl] = useState("");
  const [query, setQuery] = useState("state:open");
  const [target, setTarget] = useState<string>();
  const [userRole, setUserRole] = useState<UserRole>("involves");
  const [reviewerDraft, setReviewerDraft] = useState<string>();
  const [agentPicker, setAgentPicker] = useState<"model" | "thinking">();
  const [agentModels, setAgentModels] = useState<AgentModels>();
  const [found, setFound] = useState<{ data: SearchResult; query: string; page: number }>();
  const [filter, setFilter] = useState("");
  const [archived, setArchived] = useState(false);
  const [stateFilter, setStateFilter] = useState<StateFilter>("all");
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>("all");
  const [queuePages, setQueuePages] = useState<Partial<Record<Lane, number>>>({});
  const [discoverPages, setDiscoverPages] = useState<Partial<Record<Lane, number>>>({});
  const [expandedLanes, setExpandedLanes] = useState<Record<BoardTab, Lane | null>>({ queue: null, discover: null });
  const [expandedVisibleIds, setExpandedVisibleIds] = useState<string[]>([]);
  const [showHidden, setShowHidden] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [requestingBriefs, setRequestingBriefs] = useState(false);
  const claim = useRef(false);
  const requestedBriefs = useRef(new Set<string>());
  const readGeneration = useRef(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const report = useCallback((error: unknown) => setError(error instanceof Error ? error.message : String(error)), []);
  const reviewer = board?.reviewer ?? null;
  const agentModelId = board?.agentModelId ?? null;
  const selectedAgentModel = agentModels?.models.find((model) => model.id === agentModelId);
  const defaultAgentModelLabel = agentModels ? `Paseo default (${agentModels.defaultModel.label})` : "Paseo default";
  const agentModelLabel = selectedAgentModel?.label ?? agentModelId ?? defaultAgentModelLabel;
  const effectiveAgentModel = agentModelId === null ? agentModels?.defaultModel : selectedAgentModel;
  const agentThinkingOptionId = board?.agentThinkingOptionId ?? null;
  const selectedThinkingOption = effectiveAgentModel?.thinkingOptions.find(({ id }) => id === agentThinkingOptionId);
  const agentThinkingLabel = selectedThinkingOption?.label ?? (agentModels ? null : agentThinkingOptionId) ?? "Automatic";
  const searchUser = target ?? reviewer ?? "";
  const discoveredReviews = useDiscoverReviews(board ? found?.data : undefined, reviewer);

  const reload = useCallback(async () => {
    const own = ++readGeneration.current;
    const data = await read({});
    if (own === readGeneration.current) setBoard(data);
  }, [read]);

  useEffect(() => { void reload().catch(report); }, [reload, report]);
  const hasPendingBriefs = Boolean(board?.briefs.some((item) => item.status === "pending"));
  const hasPendingWork = hasPendingBriefs || Boolean(board?.rules.some((rule) => rule.run?.status === "running"));
  useEffect(() => {
    if (!hasPendingWork) return;
    const timer = setInterval(() => { void reload().catch(report); }, 3500);
    return () => clearInterval(timer);
  }, [hasPendingWork, reload, report]);

  async function action<T>(label: string, work: () => Promise<T>): Promise<T | undefined> {
    if (claim.current) return;
    claim.current = true;
    setBusy(label);
    setError("");
    setNotice("");
    try {
      return await work();
    } catch (error) {
      report(error);
      return undefined;
    } finally {
      claim.current = false;
      setBusy(undefined);
    }
  }

  function toggleAgentPicker(picker: "model" | "thinking") {
    const next = agentPicker === picker ? undefined : picker;
    setAgentPicker(next);
    if (!next) return;
    void action("Loading agent models…", async () => {
      const [models] = await Promise.all([readAgentModels({}), reload()]);
      setAgentModels(models);
    });
  }

  function chooseAgentModel(modelId: string | null) {
    void action("Saving agent model…", async () => {
      await updateAgentModel({ modelId });
      await reload();
      setAgentPicker(undefined);
    });
  }

  function chooseAgentThinking(modelId: string, thinkingOptionId: string | null) {
    void action("Saving thinking effort…", async () => {
      await updateAgentThinking({ modelId, thinkingOptionId });
      await reload();
      setAgentPicker(undefined);
    });
  }

  function openAgent(agentId: string) {
    if (!navigation) throw new Error("Update the Paseo client to open review sessions from the dashboard.");
    navigation.openAgent({ agentId, serverId: host.id });
  }

  function visitAgent(agentId: string) {
    try { openAgent(agentId); } catch (error) { report(error); }
  }

  async function loadSearch(value: string, page: number) {
    await action("Searching GitHub…", async () => {
      const data = await search({ query: value.trim(), page });
      setFound({ data, query: value.trim(), page });
      setDiscoverPages({});
    });
  }

  function searchByUser() {
    const user = githubUser.safeParse(searchUser);
    if (searchUser.trim() && !user.success) {
      setError("Enter a GitHub username or clear the user filter.");
      return;
    }
    void loadSearch([query.trim(), user.success ? `${userRole}:${user.data}` : ""].filter(Boolean).join(" "), 1);
  }

  function selectTab(next: Tab) {
    if (next !== tab) setExpandedVisibleIds([]);
    setTab(next);
    if (next === "discover" && !found && searchUser.trim() && !claim.current) searchByUser();
  }

  function expandLane(view: BoardTab, lane: Lane | null) {
    if (expandedLanes[view] === lane) return;
    setExpandedLanes((current) => ({ ...current, [view]: lane }));
    setExpandedVisibleIds([]);
  }

  async function add(value: string, source: "Manual" | "GitHub search") {
    await action("Tracking pull request…", async () => {
      const saved = await track({ url: value, source });
      if (source === "Manual") {
        setUrl("");
        setTab("queue");
        expandLane("queue", null);
        setArchived(saved.archivedAt !== null);
        setFilter("");
        setStateFilter("all");
        setReviewFilter("all");
        setQueuePages({});
      }
      await reload();
      setNotice(saved.archivedAt === null ? "Pull request is in your inbox." : "Pull request is in your archive.");
    });
  }

  const entries = board?.pulls ?? [];
  const byId = new Map(entries.map((entry) => [entry.pull.id, entry]));
  const inboxCount = entries.filter((entry) => entry.archivedAt === null).length;
  const briefsById = new Map(board?.briefs.map((brief) => [brief.id, brief]));
  const briefFor = (pull: PullSummary) => {
    const brief = briefsById.get(pull.id);
    return brief?.updatedAt === pull.updatedAt ? brief : undefined;
  };
  const keyword = filter.trim().toLowerCase();
  const visible = entries.filter((entry) => {
    const { pull } = entry;
    const searchText = `${pull.repository} #${pull.number} ${pull.title} ${pull.author ?? ""} ${pull.labels.join(" ")} ${entry.sources.join(" ")} ${briefFor(pull)?.text ?? ""}`;
    return (entry.archivedAt !== null) === archived && (stateFilter === "all" || pull.state === stateFilter)
      && matchesReview(entry, reviewFilter) && searchText.toLowerCase().includes(keyword);
  }).sort((left, right) => right.pull.updatedAt.localeCompare(left.pull.updatedAt));
  const columns = trackedColumns(visible, queuePages);
  const queueLane = columns.find(({ id }) => id === expandedLanes.queue);
  const expandedVisible = new Set(expandedVisibleIds);
  const shown = queueLane ? queueLane.allEntries.filter(({ pull }) => expandedVisible.has(pull.id)) : columns.flatMap((column) => column.entries);
  const filterCount = Number(stateFilter !== "all") + Number(reviewFilter !== "all");
  const locked = busy !== undefined;
  const hiddenIds = new Set(board?.hiddenPullIds);
  const matches = (found?.data.pulls ?? []).map((result) => {
    const saved = byId.get(result.id);
    const pull = saved && saved.pull.updatedAt > result.updatedAt ? saved.pull : result;
    const status = discoveredReviews?.get(pull.id);
    const cached = saved?.pull.updatedAt === pull.updatedAt ? saved.review : null;
    return { pull, saved, status, review: status?.review ?? cached };
  });
  const visibleMatches = matches.filter((entry) => !hiddenIds.has(entry.pull.id));
  const hiddenCount = matches.length - visibleMatches.length;
  const discovered = showHidden ? matches : visibleMatches;
  const discoverBoard = discoverColumns(discovered, discoverPages);
  const discoverLane = discoverBoard.find(({ id }) => id === expandedLanes.discover);
  const shownInDiscover = discoverLane ? discoverLane.allEntries.filter(({ pull }) => expandedVisible.has(pull.id))
    : discoverBoard.flatMap((column) => column.entries);
  const checkingReviews = reviewer !== null && discovered.some(({ status }) => !status);
  const matchingCount = found?.data.total ?? 0;
  const searchPages = Math.max(1, Math.ceil(Math.min(matchingCount, githubSearchResultLimit) / githubDiscoverPageSize));
  const firstSearchResult = found ? (found.page - 1) * githubDiscoverPageSize + 1 : 0;
  const displayedPulls = (tab === "discover" ? shownInDiscover : tab === "queue" ? shown : []).map((entry) => entry.pull);
  const failedBriefs = displayedPulls.filter((pull) => briefFor(pull)?.status === "failed");

  const submitBriefs = useCallback(async (pulls: PullSummary[], retry: boolean) => {
    setRequestingBriefs(true);
    try {
      await requestBriefs({ pulls, retry });
    } finally {
      await reload().catch(report);
      setRequestingBriefs(false);
    }
  }, [requestBriefs, reload, report]);

  useEffect(() => {
    if (!board || hasPendingBriefs || requestingBriefs) return;
    const missing = displayedPulls.filter((pull) => !briefFor(pull) && !requestedBriefs.current.has(`${pull.id}:${pull.updatedAt}`)).slice(0, briefBatchSize);
    if (!missing.length) return;
    for (const pull of missing) requestedBriefs.current.add(`${pull.id}:${pull.updatedAt}`);
    void submitBriefs(missing, false).catch(report);
  }, [board, displayedPulls, hasPendingBriefs, requestingBriefs, submitBriefs, report]);

  async function refreshVisible() {
    await action("Refreshing GitHub status…", async () => {
      const ids = shown.map((entry) => entry.pull.id);
      let issues = 0;
      for (let offset = 0; offset < ids.length; offset += 3) {
        const refreshed = await refresh({ ids: ids.slice(offset, offset + 3) });
        issues += refreshed.filter((entry) => entry.refreshError !== null).length;
      }
      await reload();
      setNotice(issues ? `${issues} PRs have status details to check.` : `Refreshed ${ids.length} PRs.`);
    });
  }

  function card({ pull, review: personalReview }: ReviewEntry, discovery: boolean, status?: DiscoverReview) {
    const saved = byId.get(pull.id);
    const hidden = discovery && hiddenIds.has(pull.id);
    function requestReview(requireLatest = false) {
      const navigate = !discovery && !requireLatest;
      const label = requireLatest ? "Checking for a new revision…" : navigate ? "Opening review…" : "Starting review…";
      void action(label, async () => {
        if (navigate && !navigation) throw new Error("Update the Paseo client to open review sessions from the dashboard.");
        const entry = saved ?? await track({ url: pull.url, source: "GitHub search" });
        try {
          if (entry.archivedAt !== null) {
            setNotice("Pull request is in your archive.");
            return;
          }
          const { agentId } = await review({ id: entry.pull.id, requireLatest });
          if (navigate) openAgent(agentId);
          else if (requireLatest && entry.session?.ready && entry.session.agentId === agentId) {
            setNotice("The existing review session covers the latest commit.");
          } else setNotice("Review session is ready.");
        } finally {
          await reload().catch(report);
        }
      });
    }
    return <PullCard key={pull.id} pull={pull} brief={briefFor(pull)} saved={saved} discovery={discovery} hidden={hidden} busy={locked} styles={styles} theme={theme}
      review={personalReview} reviewPending={discovery && reviewer !== null && !status}
      statusError={discovery ? status?.error ?? null : saved?.refreshError ?? null}
      onError={report}
      onReview={() => requestReview()}
      onUpdateReview={() => requestReview(true)}
      onOpenSession={visitAgent}
      onTrack={() => { void add(pull.url, "GitHub search"); }}
      onSetReviewed={(reviewed) => {
        void action("Saving review status…", async () => {
          await setReviewed({ id: pull.id, reviewed });
          await reload();
          setNotice(reviewed ? "Pull request marked reviewed." : "Pull request marked unreviewed.");
        });
      }}
      onToggleHidden={() => {
        void action(hidden ? "Restoring Discover result…" : "Hiding Discover result…", async () => {
          await setDiscoverHidden({ id: pull.id, hidden: !hidden });
          await reload();
          setNotice(hidden ? "Pull request is visible in Discover." : "Pull request is hidden from Discover.");
        });
      }}
      onArchive={() => {
        if (saved) void action(saved.archivedAt === null ? "Archiving…" : "Restoring…", async () => {
          await archive({ id: saved.pull.id, archived: saved.archivedAt === null });
          await reload();
        });
      }} />;
  }

  async function save(input: { id?: string; name: string; prompt: string }): Promise<RuleSummary | undefined> {
    return action("Saving rule…", async () => {
      const saved = await saveRule(input);
      await reload();
      return saved;
    });
  }

  const content = (
    <>
      <View style={[styles.frame, tab !== "rules" && styles.boardFrame]}>
        <View style={styles.header}>
          <View style={styles.logo}><Icon name="GitPullRequest" size={19} color={c.accent} /></View>
          <View style={{ flex: 1 }}>
            <Text style={styles.heading} accessibilityRole="header">PR Dashboard</Text>
            <Text style={styles.meta}>{reviewer ? `Review status for @${reviewer}` : "Set a GitHub reviewer to show personal review status."}</Text>
          </View>
          <Action label={reviewer ? "Change reviewer" : "Set reviewer"} variant="quiet" styles={styles} disabled={locked || !board}
            onPress={() => setReviewerDraft(reviewer ?? "")} />
        </View>
        {reviewerDraft !== undefined && <View style={styles.row}>
          <TextInput accessibilityLabel="Review status GitHub user" placeholder="GitHub username" placeholderTextColor={c.foregroundMuted}
            autoCapitalize="none" autoCorrect={false} style={[styles.input, styles.growth]} value={reviewerDraft} maxLength={40} onChangeText={setReviewerDraft} />
          <Action label="Save reviewer" variant="primary" styles={styles} disabled={locked || !githubUser.safeParse(reviewerDraft).success} onPress={() => {
            void action("Updating reviewer…", async () => {
              await updateReviewer({ username: reviewerDraft });
              await reload();
              setReviewerDraft(undefined);
            });
          }} />
          <Action label="Cancel" variant="quiet" styles={styles} disabled={locked} onPress={() => setReviewerDraft(undefined)} />
        </View>}
        <View style={styles.row}>
          <TextInput accessibilityLabel="GitHub pull request URL" placeholder="Paste a GitHub pull request URL" placeholderTextColor={c.foregroundMuted}
            autoCapitalize="none" autoCorrect={false} keyboardType="url" maxLength={500} style={[styles.input, styles.growth]}
            value={url} onChangeText={setUrl} onSubmitEditing={() => { if (url.trim()) void add(url, "Manual"); }} />
          <Action label="Track PR" icon="Plus" variant="primary" styles={styles} disabled={!url.trim() || locked} onPress={() => { void add(url, "Manual"); }} />
          <Action label={`Agent model: ${agentModelLabel}`} icon={agentPicker === "model" ? "ChevronUp" : "ChevronDown"} styles={styles}
            disabled={locked || !board} onPress={() => toggleAgentPicker("model")} />
          <Action label={`Thinking effort: ${agentThinkingLabel}`} icon={agentPicker === "thinking" ? "ChevronUp" : "ChevronDown"} styles={styles}
            disabled={locked || !board} onPress={() => toggleAgentPicker("thinking")} />
        </View>
        {agentPicker === "model" && <View style={styles.card}>
          <Text style={styles.meta}>Model for new PR reviews, discovery runs, and summary sessions.</Text>
          {agentModels && agentModelId !== null && !selectedAgentModel &&
            <Text style={[styles.meta, { color: c.statusWarning }]}>The saved model is unavailable on this host.</Text>}
          <View style={styles.row}>
            <Action label={defaultAgentModelLabel} selected={agentModelId === null} styles={styles} disabled={locked} onPress={() => chooseAgentModel(null)} />
            {agentModels?.models.map(({ id, label }) => <Action key={id} label={label} selected={agentModelId === id} styles={styles}
              disabled={locked} onPress={() => chooseAgentModel(id)} />)}
          </View>
        </View>}
        {agentPicker === "thinking" && agentModels && <View style={styles.card}>
          {effectiveAgentModel ? <>
            <Text style={styles.meta}>{effectiveAgentModel.thinkingOptions.length
              ? "Automatic uses the model default for reviews. Discovery and summaries prefer Low when available."
              : "Thinking effort is automatic for this model."}</Text>
            {agentThinkingOptionId !== null && !selectedThinkingOption &&
              <Text style={[styles.meta, { color: c.statusWarning }]}>The saved thinking effort is unavailable for this model.</Text>}
            <View style={styles.row}>
              <Action label="Automatic" selected={!selectedThinkingOption} styles={styles}
                disabled={locked} onPress={() => chooseAgentThinking(effectiveAgentModel.id, null)} />
              {effectiveAgentModel.thinkingOptions.map(({ id, label }) =>
                <Action key={id} label={label} selected={selectedThinkingOption?.id === id} styles={styles} disabled={locked}
                  onPress={() => chooseAgentThinking(effectiveAgentModel.id, id)} />)}
            </View>
          </> : <Text style={styles.meta}>Choose an available Agent model to see its thinking options.</Text>}
        </View>}
        <View style={styles.tabs} accessibilityRole="tablist">
          {tabs.map(({ id, label }) => <Pressable key={id} accessibilityRole="tab" accessibilityState={{ selected: tab === id }} onPress={() => selectTab(id)} style={[styles.tab, tab === id && styles.activeTab]}>
            <Text style={[styles.tabText, tab === id && styles.activeTabText]}>{label}</Text>
          </Pressable>)}
        </View>
        {busy && <View style={styles.row}><ActivityIndicator size="small" color={c.accent} /><Text accessibilityLiveRegion="polite" style={styles.meta}>{busy}</Text></View>}
        {error && <View style={[styles.alert, styles.row]} accessibilityRole="alert">
          <Text style={[styles.body, { color: c.statusWarning, flexShrink: 1 }]}>{error}</Text>
          <Action label="Dismiss" styles={styles} variant="quiet" onPress={() => setError("")} />
          {!board && <Action label="Retry" styles={styles} onPress={() => { void action("Loading dashboard…", reload); }} />}
        </View>}
        {notice && <Text accessibilityLiveRegion="polite" style={styles.meta}>{notice}</Text>}
        {failedBriefs.length > 0 && <View style={styles.row}>
          <Text style={styles.meta}>{failedBriefs.length} Chinese summaries are unavailable.</Text>
          <Action label="Retry summaries" styles={styles} disabled={locked || hasPendingBriefs || requestingBriefs}
            onPress={() => { void action("Requesting Chinese summaries…", () => submitBriefs(failedBriefs.slice(0, briefBatchSize), true)); }} />
        </View>}
        {tab === "queue" && board && <>
          <View style={styles.row}>
            <Action label={`Inbox (${inboxCount})`} selected={!archived} styles={styles} onPress={() => { setArchived(false); setQueuePages({}); }} />
            <Action label={`Archive (${entries.length - inboxCount})`} selected={archived} styles={styles} onPress={() => { setArchived(true); setQueuePages({}); }} />
            <TextInput accessibilityLabel="Filter tracked pull requests" placeholder="Filter tracked PRs" placeholderTextColor={c.foregroundMuted}
              autoCapitalize="none" autoCorrect={false} style={[styles.input, styles.boardInput]} value={filter} onChangeText={(value) => { setFilter(value); setQueuePages({}); }} />
            <Action label={filterCount ? `Filters (${filterCount})` : "Filters"} icon="SlidersHorizontal" selected={showFilters} styles={styles} onPress={() => setShowFilters((show) => !show)} />
            <Action label="Refresh shown" icon="RefreshCw" styles={styles} onPress={() => { void refreshVisible(); }} disabled={locked || shown.length === 0} />
          </View>
          {showFilters && <View style={styles.stack}>
            <View style={styles.row}>{states.map(([value, label]) => <Action key={value} label={label} selected={stateFilter === value} styles={styles} onPress={() => { setStateFilter(value); setQueuePages({}); }} />)}</View>
            <View style={styles.row}>{reviews.map(([value, label]) => <Action key={value} label={label} selected={reviewFilter === value} styles={styles} onPress={() => { setReviewFilter(value); setQueuePages({}); }} />)}</View>
          </View>}
          {reviewer && shown.some((entry) => entry.checkedFor?.toLowerCase() !== reviewer.toLowerCase()) &&
            <Text style={styles.meta}>Refresh shown to load @{reviewer}&apos;s review status.</Text>}
          {!queueLane && (!archived && entries.length === 0 ? <Empty title="No tracked pull requests" styles={styles} detail="Track a link, search GitHub, or run a discovery rule.">
            <Action label="Discover PRs" icon="Search" styles={styles} onPress={() => selectTab("discover")} />
          </Empty> : <PullBoard columns={columns} styles={styles} theme={theme} renderCard={(entry) => card(entry, false)}
            onExpand={(lane) => expandLane("queue", lane)} onPage={(lane, page) => setQueuePages((pages) => ({ ...pages, [lane]: page }))} />)}
        </>}
        {tab === "queue" && !board && !error && <ActivityIndicator size="small" color={c.accent} accessibilityLabel="Loading dashboard" />}
        {tab === "discover" && <>
          <View style={styles.row}>
            <TextInput accessibilityLabel="Search by GitHub user" placeholder="GitHub user (optional)" placeholderTextColor={c.foregroundMuted}
              autoCapitalize="none" autoCorrect={false} maxLength={40} style={[styles.input, styles.growth]} value={searchUser} onChangeText={setTarget} onSubmitEditing={searchByUser} />
            {userRoles.map(([value, label]) => <Action key={value} label={label} selected={userRole === value} styles={styles} onPress={() => setUserRole(value)} />)}
          </View>
          <View style={styles.row}>
            <TextInput accessibilityLabel="Additional GitHub search filters" placeholder="Optional filters, e.g. repo:owner/repo" placeholderTextColor={c.foregroundMuted}
              autoCapitalize="none" autoCorrect={false} maxLength={180} style={[styles.input, styles.growth]} value={query} onChangeText={setQuery} onSubmitEditing={searchByUser} />
            <Action label="Search GitHub" icon="Search" variant="primary" styles={styles} disabled={locked} onPress={searchByUser} />
          </View>
          {found && <>
            <View style={styles.row}>
              <View style={{ flex: 1, minWidth: 128 }}>
                <Text style={styles.meta}>{matchingCount} GitHub matches
                  {matches.length > 0 ? ` · Results ${firstSearchResult}–${firstSearchResult + matches.length - 1}` : ""}
                  {` · Page ${found.page} of ${searchPages}`}{checkingReviews ? " · Checking reviews…" : ""}</Text>
                <Text style={styles.meta} selectable>{`is:pr ${found.query}`.trim()}</Text>
              </View>
              {hiddenCount > 0 && <Action label={`Show hidden (${hiddenCount})`} icon="Eye" selected={showHidden} styles={styles} disabled={locked}
                onPress={() => { setShowHidden((show) => !show); setDiscoverPages({}); }} />}
              {(found.page > 1 || found.data.hasNext) && <>
                <Action label="Previous GitHub page" icon="ChevronLeft" styles={styles} disabled={found.page <= 1 || locked} onPress={() => { void loadSearch(found.query, found.page - 1); }} />
                <Action label="Next GitHub page" icon="ChevronRight" styles={styles} disabled={!found.data.hasNext || locked} onPress={() => { void loadSearch(found.query, found.page + 1); }} />
              </>}
            </View>
            {matchingCount > githubSearchResultLimit
              ? <Text style={styles.meta}>GitHub returns up to {githubSearchResultLimit.toLocaleString()} results per search. Use repo: or created: to narrow the query.</Text>
              : found.data.incomplete && <Text style={styles.meta}>GitHub returned partial results. Try narrowing the query.</Text>}
            {!discoverLane && (discovered.length ? <PullBoard columns={discoverBoard} styles={styles} theme={theme}
              renderCard={(entry) => card(entry, true, entry.status)} onExpand={(lane) => expandLane("discover", lane)}
              onPage={(lane, page) => setDiscoverPages((pages) => ({ ...pages, [lane]: page }))} />
              : <Empty title={hiddenCount ? "All pull requests on this page are hidden" : "No pull requests found"}
                detail={hiddenCount ? "Select Show hidden or browse another GitHub page." : "Try a different repository, reviewer or search filter."} styles={styles} />)}
          </>}
        </>}
        {tab === "rules" && <Rules rules={board?.rules ?? []} reviewer={reviewer} busy={locked} styles={styles} theme={theme} onSave={save}
          onRun={(id) => { void action("Starting discovery agent…", async () => { await runRule({ id }); await reload(); }); }}
          onDelete={(id) => { void action("Deleting rule…", async () => { await deleteRule({ id }); await reload(); }); }}
          onOpen={visitAgent} />}
      </View>
    </>
  );

  if (tab === "queue" && board && queueLane) return <ExpandedPullLane key={`queue-${queueLane.id}`} columns={columns} column={queueLane} header={content}
    onExpand={(lane) => expandLane("queue", lane)} onVisible={setExpandedVisibleIds} renderCard={(entry) => card(entry, false)} styles={styles} theme={theme} />;
  if (tab === "discover" && found && discoverLane) return <ExpandedPullLane key={`discover-${discoverLane.id}`} columns={discoverBoard} column={discoverLane} header={content}
    onExpand={(lane) => expandLane("discover", lane)} onVisible={setExpandedVisibleIds} renderCard={(entry) => card(entry, true, entry.status)} styles={styles} theme={theme} />;

  return <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">{content}</ScrollView>;
}

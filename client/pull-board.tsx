import { Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import type { ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";

import type { PersonalReview, PullSummary, SavedPull } from "../shared/contracts";
import { Action } from "./controls";
import type { Styles, Theme } from "./styles";

const lanes = {
  pending: { title: "To review", icon: "Circle", color: "statusWarning" },
  untracked: { title: "Untracked", icon: "Circle", color: "foregroundMuted" },
  tracked: { title: "Tracked", icon: "BookmarkCheck", color: "accent" },
  reviewed: { title: "Reviewed", icon: "MessageSquare", color: "accent" },
  commented: { title: "Commented", icon: "MessageSquare", color: "accent" },
  approved: { title: "Approved", icon: "CircleCheck", color: "statusSuccess" },
  merged: { title: "Merged", icon: "GitMerge", color: "accent" },
  closed: { title: "Closed", icon: "GitPullRequestClosed", color: "foregroundMuted" },
} as const;
export type Lane = keyof typeof lanes;
type LanePages = Partial<Record<Lane, number>>;

export type ReviewEntry = { pull: PullSummary; review: PersonalReview | null };

const pageSize = 4;
const laneGap = 8;
const minLaneWidth = 208;

function pullLane({ pull, review }: ReviewEntry) {
  if (pull.state === "merged" || pull.state === "closed") return pull.state;
  if (review?.decision === "approved") return "approved";
  return review && review.decision !== "none" ? "reviewed" : "pending";
}

function boardColumns<T>(entries: T[], pages: LanePages, order: Lane[], classify: (entry: T) => Lane) {
  return order.map((id) => {
    const group = entries.filter((entry) => classify(entry) === id);
    const total = group.length;
    const pageCount = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(pages[id] ?? 1, pageCount);
    const first = (page - 1) * pageSize;
    return { ...lanes[id], id, page, pageCount, first, total, entries: group.slice(first, first + pageSize) };
  });
}

export function trackedColumns(entries: SavedPull[], pages: LanePages) {
  return boardColumns(entries, pages, ["pending", "reviewed", "approved", "merged", "closed"], pullLane);
}

export function discoverColumns<T extends ReviewEntry & { saved: SavedPull | undefined }>(entries: T[], pages: LanePages) {
  return boardColumns(entries, pages, ["untracked", "tracked", "commented", "approved", "merged", "closed"], (entry) => {
    const lane = pullLane(entry);
    if (lane === "merged" || lane === "closed") return lane;
    if (!entry.saved) return "untracked";
    if (lane === "pending") return "tracked";
    return lane === "reviewed" ? "commented" : lane;
  });
}

export function PullBoard<T>({ columns, onPage, renderCard, styles, theme }: {
  columns: ReturnType<typeof boardColumns<T>>;
  onPage: (lane: Lane, page: number) => void;
  renderCard: (entry: T) => ReactNode;
  styles: Styles;
  theme: Theme;
}) {
  const [width, setWidth] = useState(0);
  const laneWidth = Math.max(minLaneWidth, Math.floor((width - laneGap * (columns.length - 1)) / columns.length));
  return (
    <View onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}>
      <ScrollView horizontal contentContainerStyle={styles.lanes} keyboardShouldPersistTaps="handled">
        {columns.map((column) => <View key={column.id} style={[styles.lane, { width: laneWidth }]}>
          <View style={styles.laneHeader}>
            <Icon name={column.icon} size={14} color={theme.colors[column.color]} />
            <Text accessibilityRole="header" style={styles.laneTitle}>{column.title}</Text>
            <Text accessibilityLabel={`${column.total} pull requests`} style={styles.laneCount}>{column.total}</Text>
          </View>
          {column.entries.length ? column.entries.map(renderCard) : <View style={styles.laneEmpty}><Text style={styles.meta}>No pull requests</Text></View>}
          {column.pageCount > 1 && <View style={styles.lanePager}>
            <Action label={`Previous ${column.title} page`} icon="ChevronLeft" iconOnly styles={styles} disabled={column.page === 1}
              onPress={() => onPage(column.id, column.page - 1)} />
            <Text style={styles.meta}>{column.first + 1}–{column.first + column.entries.length} of {column.total}</Text>
            <Action label={`Next ${column.title} page`} icon="ChevronRight" iconOnly styles={styles} disabled={column.page === column.pageCount}
              onPress={() => onPage(column.id, column.page + 1)} />
          </View>}
        </View>)}
      </ScrollView>
    </View>
  );
}

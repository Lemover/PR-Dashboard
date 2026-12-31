import { ExternalLink, Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, Text, View } from "react-native";

import type { BriefSummary, PersonalReview, PullSummary, SavedPull } from "../shared/contracts";
import { Action, Badge } from "./controls";
import type { Styles, Theme } from "./styles";

const reviewText = { none: "No GitHub review", commented: "Commented", approved: "Approved", "changes-requested": "Changes requested", dismissed: "Review dismissed" };
const stateText = { open: null, draft: "Draft", merged: "Merged", closed: "Closed" };

function date(timestamp: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(timestamp));
}

export function PullCard({ pull, brief, saved, review, reviewPending, statusError, discovery, hidden, busy, styles, theme,
  onReview, onUpdateReview, onOpenSession, onTrack, onSetReviewed, onToggleHidden, onArchive, onError }: {
  pull: PullSummary;
  brief: BriefSummary | undefined;
  saved: SavedPull | undefined;
  review: PersonalReview | null;
  reviewPending: boolean;
  statusError: string | null;
  discovery: boolean;
  hidden: boolean;
  busy: boolean;
  styles: Styles;
  theme: Theme;
  onReview: () => void;
  onUpdateReview: () => void;
  onOpenSession: (agentId: string) => void;
  onTrack: () => void;
  onSetReviewed: (reviewed: boolean) => void;
  onToggleHidden: () => void;
  onArchive: () => void;
  onError: (error: unknown) => void;
}) {
  const c = theme.colors;
  const decision = review?.decision;
  const archived = Boolean(saved && saved.archivedAt !== null);
  const session = saved?.session?.ready ? saved.session : null;
  const newRevision = Boolean(session && session.headSha !== saved?.pull.headSha);
  const finished = pull.state === "merged" || pull.state === "closed";
  const reviewComplete = finished || decision === "approved";
  const showStartReview = !archived && !reviewComplete && !session;
  const showMarkReviewed = saved !== undefined && !reviewComplete;
  const showTrack = discovery && !saved;
  const openSavedReview = session ? () => onOpenSession(session.agentId) : undefined;
  const openFromTitle = discovery || archived ? undefined : reviewComplete ? openSavedReview : onReview;
  const sessionLabel = session ? (newRevision && !reviewComplete ? "Review new revision" : "Open review") : "Start review";
  const stateLabel = stateText[pull.state];
  const head = saved?.pull.updatedAt === pull.updatedAt ? saved.pull.headSha : undefined;
  const differentHead = head && review?.commit && review.commit !== head;
  const repositoryName = pull.repository.slice(pull.repository.lastIndexOf("/") + 1);
  const reference = `${pull.repository} #${pull.number}`;
  const summary = brief?.text || (brief?.status === "review-required" && showStartReview ? "Start a review to generate the Chinese summary."
    : brief?.status === "failed" || brief?.status === "review-required" ? "Chinese summary unavailable" : "Preparing Chinese summary…");
  const showVerdict = !decision || decision === "changes-requested" || decision === "dismissed" || finished
    || (!discovery && decision === "commented") || (discovery && !saved && decision !== "none");
  const showReviewed = saved?.reviewed && (discovery || finished || decision === "approved");
  const verdict = decision ? reviewText[decision] : reviewPending ? "Checking GitHub review…" : "GitHub review status unavailable";
  const verdictColor = decision === "approved" ? c.statusSuccess : decision === "changes-requested" ? c.statusWarning : c.foregroundMuted;
  const trackedStatus = discovery && (archived || finished)
    ? archived ? "Archived" : saved ? "Tracked" : "Untracked"
    : undefined;
  const introduction = <>
    <View style={styles.compactRow}>
      <Text numberOfLines={2} style={styles.compactTitle}>{pull.title}</Text>
      {openFromTitle && <Icon name="ArrowUpRight" size={14} color={c.accent} />}
    </View>
    <Text numberOfLines={2} style={styles.compactSummary}>{summary}</Text>
  </>;

  return (
    <View style={styles.compactCard}>
      <View style={styles.compactRow}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <ExternalLink href={pull.url} accessibilityLabel={`Open ${reference} on GitHub`} onError={onError}>
            <View style={styles.compactRef}>
              <Icon name="GitPullRequest" size={12} color={c.foregroundMuted} />
              <Text numberOfLines={1} style={[styles.meta, { flexShrink: 1 }]}>{repositoryName}</Text>
              <Text style={styles.ref}>#{pull.number}</Text>
            </View>
          </ExternalLink>
        </View>
        {discovery && <Action label={hidden ? `Unhide ${reference} in Discover` : `Hide ${reference} from Discover`}
          icon={hidden ? "Eye" : "EyeOff"} iconOnly variant="quiet" onPress={onToggleHidden} disabled={busy} styles={styles} />}
        {saved && <Action label={`${archived ? "Restore" : "Archive"} ${reference}`} icon={archived ? "RotateCcw" : "Archive"} iconOnly
          variant="quiet" onPress={onArchive} disabled={busy} styles={styles} />}
      </View>
      {openFromTitle ? <Pressable onPress={openFromTitle} disabled={busy}
        accessibilityRole="button" accessibilityLabel={`${sessionLabel} for ${pull.title}`}
        style={({ pressed }) => [styles.compactOpen, pressed && { opacity: 0.72 }]}>{introduction}</Pressable>
        : <View style={styles.compactOpen}>{introduction}</View>}
      {(showVerdict || showReviewed || stateLabel || saved?.pull.reviewRequested || differentHead || trackedStatus || newRevision || hidden) && <View style={styles.compactBadges}>
        {stateLabel && <Badge text={stateLabel} color={pull.state === "merged" ? c.statusSuccess : c.foregroundMuted} styles={styles} compact />}
        {showVerdict && <Badge text={verdict} color={verdictColor} styles={styles} compact />}
        {showReviewed && <Badge text="Reviewed" color={c.accent} styles={styles} compact />}
        {saved?.pull.reviewRequested && <Badge text="Review requested" color={c.accent} styles={styles} compact />}
        {differentHead && <Badge text="Review on older commit" color={c.statusWarning} styles={styles} compact />}
        {newRevision && <Badge text="New revision" color={c.statusWarning} styles={styles} compact />}
        {hidden && <Badge text="Hidden" color={c.foregroundMuted} styles={styles} compact />}
        {trackedStatus && <Badge text={trackedStatus} color={c.foregroundMuted} styles={styles} compact />}
      </View>}
      <View style={styles.activity}>
        {pull.author && <View style={styles.authorBadge}>
          <Text numberOfLines={1} style={[styles.meta, styles.authorName]}>@{pull.author}</Text>
        </View>}
        <Text numberOfLines={1} style={[styles.meta, styles.activityDate]}>{date(pull.updatedAt)}</Text>
      </View>
      {statusError && <Text numberOfLines={1} style={[styles.meta, { color: c.statusWarning }]}>{statusError}</Text>}
      {(showTrack || showStartReview || openSavedReview || showMarkReviewed) && <View style={styles.compactActions}>
        {showTrack && <Action label="Track" onPress={onTrack} disabled={busy} styles={styles} />}
        {!archived && session && <Action label="Update Review" icon="RefreshCw" variant={newRevision ? "primary" : "default"}
          onPress={onUpdateReview} disabled={busy} styles={styles} />}
        {showStartReview && <Action label="Start Review" variant="primary" onPress={onReview} disabled={busy} styles={styles} />}
        {openSavedReview && <Action label={`Open review session for ${reference}`} icon="ArrowUpRight" iconOnly
          onPress={openSavedReview} disabled={busy} styles={styles} />}
        {showMarkReviewed && <Action label={saved.reviewed ? "Mark unreviewed" : "Mark reviewed"} icon={saved.reviewed ? "Undo2" : "Check"}
          onPress={() => onSetReviewed(!saved.reviewed)} disabled={busy} styles={styles} />}
      </View>}
    </View>
  );
}

import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { StyleSheet } from "react-native";

export type Theme = PluginScreenProps["theme"];

export function dashboardStyles({ colors, fontSize }: Theme) {
  const base = fontSize?.base ?? 14;
  const small = fontSize?.sm ?? 12;
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.surface0 },
    content: { padding: 14, paddingBottom: 32 },
    frame: { width: "100%", maxWidth: 1080, alignSelf: "center", gap: 12 },
    boardFrame: { maxWidth: "100%" },
    header: { flexDirection: "row", alignItems: "center", gap: 10 },
    logo: { width: 32, height: 32, alignItems: "center", justifyContent: "center", borderRadius: 8, backgroundColor: colors.surface2 },
    heading: { color: colors.foreground, fontSize: base + 7, fontWeight: "700", letterSpacing: -0.35 },
    body: { color: colors.foreground, fontSize: base, lineHeight: base + 7 },
    meta: { color: colors.foregroundMuted, fontSize: small, lineHeight: small + 5 },
    title: { color: colors.foreground, fontSize: base + 2, fontWeight: "700", lineHeight: base + 7 },
    row: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
    stack: { gap: 10 },
    growth: { flexGrow: 1, flexBasis: 220, minWidth: 100 },
    action: { flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center", minHeight: 34, borderRadius: 7, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 10, paddingVertical: 5 },
    actionText: { color: colors.foreground, fontSize: small, fontWeight: "600" },
    actionPrimary: { borderColor: colors.accent, backgroundColor: colors.accent },
    actionPrimaryText: { color: colors.accentForeground },
    actionQuiet: { borderColor: "transparent" },
    iconAction: { minHeight: 28, width: 28, paddingHorizontal: 0, paddingVertical: 0 },
    tabs: { flexDirection: "row", borderBottomColor: colors.border, borderBottomWidth: 1, gap: 15 },
    tab: { borderBottomWidth: 2, borderBottomColor: "transparent", paddingVertical: 10, paddingHorizontal: 3 },
    activeTab: { borderBottomColor: colors.accent },
    tabText: { color: colors.foregroundMuted, fontSize: base, fontWeight: "600" },
    activeTabText: { color: colors.foreground },
    input: { color: colors.foreground, backgroundColor: colors.surface0, minHeight: 36, borderColor: colors.border, borderWidth: 1, borderRadius: 7, paddingHorizontal: 11, paddingVertical: 7, fontSize: base },
    boardInput: { flexGrow: 1, flexBasis: 140, minWidth: 100 },
    prompt: { minHeight: 106, textAlignVertical: "top" },
    card: { backgroundColor: colors.surface1, borderColor: colors.border, borderWidth: 1, borderRadius: 10, padding: 14, gap: 9 },
    badge: { alignSelf: "flex-start", borderColor: colors.border, borderWidth: 1, borderRadius: 5, paddingHorizontal: 7, paddingVertical: 2 },
    badgeText: { fontSize: small, fontWeight: "600" },
    compactBadge: { maxWidth: "100%", paddingHorizontal: 5, paddingVertical: 1 },
    compactBadgeText: { fontSize: Math.max(10, small - 1) },
    activity: { flexDirection: "row", alignItems: "center", gap: 6, maxWidth: "100%" },
    authorBadge: { flexShrink: 1, minWidth: 0, backgroundColor: "rgba(221, 151, 70, 0.19)", borderRadius: 5, paddingHorizontal: 6, paddingVertical: 1 },
    authorName: { color: colors.foreground, fontWeight: "600" },
    activityDate: { flexShrink: 0, maxWidth: "60%" },
    ref: { color: colors.accent, fontSize: small, fontWeight: "700" },
    divider: { borderTopColor: colors.border, borderTopWidth: 1, paddingTop: 9 },
    alert: { borderColor: colors.statusWarning, borderWidth: 1, borderRadius: 8, padding: 10 },
    empty: { backgroundColor: colors.surface1, borderColor: colors.border, borderWidth: 1, borderRadius: 10, paddingVertical: 30, paddingHorizontal: 18, gap: 9, alignItems: "center" },
    lanes: { gap: 8, paddingBottom: 8, alignItems: "stretch" },
    lane: { backgroundColor: colors.surface1, borderRadius: 9, padding: 7, gap: 7, minHeight: 185 },
    laneHeader: { flexDirection: "row", alignItems: "center", gap: 7, minHeight: 29, paddingHorizontal: 3 },
    laneTitle: { color: colors.foreground, fontSize: base, fontWeight: "700", flexShrink: 1 },
    laneCount: { color: colors.foregroundMuted, fontSize: small, fontWeight: "600", fontVariant: ["tabular-nums"] },
    laneEmpty: { borderColor: colors.border, borderWidth: 1, borderStyle: "dashed", borderRadius: 6, paddingVertical: 17, alignItems: "center" },
    lanePager: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    compactCard: { backgroundColor: colors.surface0, borderColor: colors.border, borderWidth: 1, borderRadius: 7, padding: 8, gap: 5 },
    compactRow: { flexDirection: "row", alignItems: "center", gap: 5 },
    compactRef: { flexDirection: "row", alignItems: "center", gap: 4 },
    compactTitle: { color: colors.foreground, fontWeight: "700", fontSize: base, lineHeight: base + 4, flex: 1 },
    compactSummary: { color: colors.foregroundMuted, fontSize: small, lineHeight: small + 5 },
    compactOpen: { gap: 3, paddingVertical: 2, borderRadius: 4 },
    compactBadges: { flexDirection: "row", flexWrap: "wrap", gap: 4 },
    compactActions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, paddingTop: 3 },
  });
}

export type Styles = ReturnType<typeof dashboardStyles>;

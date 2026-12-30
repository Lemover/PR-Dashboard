import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { IconProps } from "@getpaseo/plugin/client/ui";

import type { Styles } from "./styles";

export function Action({ label, onPress, styles, icon, iconOnly = false, disabled = false, variant = "default", selected }: {
  label: string;
  onPress: () => void;
  styles: Styles;
  icon?: IconProps["name"];
  iconOnly?: boolean;
  disabled?: boolean;
  variant?: "default" | "primary" | "quiet";
  selected?: boolean;
}) {
  const primary = variant === "primary" || selected;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={iconOnly ? label : undefined}
      accessibilityState={{ disabled, ...(selected === undefined ? {} : { selected }) }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.action, iconOnly && styles.iconAction, variant === "quiet" && styles.actionQuiet, primary && styles.actionPrimary, { opacity: disabled ? 0.5 : pressed ? 0.74 : 1 }]}
    >
      {icon && <Icon name={icon} size={14} color={(primary ? styles.actionPrimaryText : styles.actionText).color} />}
      {!iconOnly && <Text style={[styles.actionText, primary && styles.actionPrimaryText]}>{label}</Text>}
    </Pressable>
  );
}

export function Badge({ text, color, styles, compact = false }: { text: string; color: string; styles: Styles; compact?: boolean }) {
  return <View style={[styles.badge, compact && styles.compactBadge]}><Text numberOfLines={compact ? 1 : undefined}
    style={[styles.badgeText, compact && styles.compactBadgeText, { color }]}>{text}</Text></View>;
}

export function Empty({ title, detail, styles, children }: { title: string; detail?: string | undefined; styles: Styles; children?: ReactNode }) {
  return (
    <View style={styles.empty}>
      <Text style={styles.title}>{title}</Text>
      {detail && <Text style={[styles.meta, { textAlign: "center" }]}>{detail}</Text>}
      {children}
    </View>
  );
}

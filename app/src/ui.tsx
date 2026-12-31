import type { ReactNode } from "react";
import { Image, Platform, Pressable, StyleSheet, Text, View } from "react-native";

const iconPaths = {
  scan: require("../assets/icons/scan.png"),
  paste: require("../assets/icons/paste.png"),
  check: require("../assets/icons/check.png"),
  phone: require("../assets/icons/phone.png"),
  desktop: require("../assets/icons/desktop.png"),
  arrow: require("../assets/icons/arrow.png"),
};

export const lime = "#9dff0a";
const base = "#020617";
const line = "#293750";
const pale = "#f8fafc";
const muted = "#b1c2d7";
const card = "#0f172a";

export function Icon({ name, color = lime }: { name: keyof typeof iconPaths; color?: string }) {
  return (
    <Image
      accessible={false}
      source={iconPaths[name]}
      style={{ width: 22, height: 22, tintColor: color }}
    />
  );
}

export function Header() {
  return (
    <View style={s.row}>
      <Image
        source={require("../assets/brand/mascot.png")}
        style={{ width: 49, height: 49 }}
        resizeMode="contain"
      />
      <View style={{ flex: 1 }}>
        <Text style={s.brand}>Passie</Text>
        <Text style={s.small}>
          by KnowAll<Text style={s.accent}>.ai</Text>
        </Text>
      </View>
      <Text style={s.badge}>DEMO</Text>
    </View>
  );
}

export function Heading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <View style={{ gap: 8 }}>
      <Text accessibilityRole="header" style={s.title}>
        {title}
      </Text>
      {children && <Text style={s.body}>{children}</Text>}
    </View>
  );
}

export function Button({
  title,
  onPress,
  icon,
  variant = "secondary",
  disabled = false,
}: {
  title: string;
  icon?: keyof typeof iconPaths;
  onPress: () => void;
  variant?: "primary" | "secondary" | "quiet";
  disabled?: boolean;
}) {
  const primary = variant === "primary";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      disabled={disabled}
      style={({ pressed }) => [s.button, s[variant], (pressed || disabled) && { opacity: 0.55 }]}
      onPress={onPress}
    >
      {icon && <Icon name={icon} color={primary ? base : lime} />}
      <Text style={[s.bold, { color: primary ? base : variant === "quiet" ? muted : pale }]}>
        {title}
      </Text>
    </Pressable>
  );
}

export function Code({ title, value }: { title: string; value: string }) {
  return (
    <View style={s.codeBlock}>
      <Text style={s.small}>{title}</Text>
      <Text style={s.code}>{value}</Text>
    </View>
  );
}

export function Row({ title, value }: { title: string; value: string }) {
  return (
    <View style={[s.row, { flexWrap: "wrap", justifyContent: "space-between", rowGap: 4 }]}>
      <Text style={s.body}>{title}</Text>
      <Text style={s.bold}>{value}</Text>
    </View>
  );
}

export const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: base },
  content: {
    flexGrow: 1,
    width: "100%",
    maxWidth: 500,
    alignSelf: "center",
    paddingHorizontal: 22,
    paddingVertical: 20,
    gap: 24,
  },
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  stack: { gap: 12 },
  card: {
    backgroundColor: card,
    borderRadius: 22,
    padding: 18,
    gap: 14,
    borderColor: line,
    borderWidth: 1,
  },
  brand: { fontSize: 26, lineHeight: 29, letterSpacing: -1, fontWeight: "800", color: pale },
  badge: {
    color: lime,
    fontSize: 12,
    fontWeight: "800",
    letterSpacing: 1.4,
    borderRadius: 12,
    overflow: "hidden",
    paddingVertical: 6,
    paddingHorizontal: 10,
    backgroundColor: "#182721",
  },
  title: { fontSize: 30, fontWeight: "800", color: pale, letterSpacing: -0.9 },
  small: { fontSize: 14, color: muted, lineHeight: 19 },
  body: { fontSize: 16, color: muted, lineHeight: 23 },
  bold: { fontSize: 16, fontWeight: "700", color: pale, flexShrink: 1 },
  accent: { color: lime },
  error: { color: "#ffb4b4", fontSize: 16, lineHeight: 23 },
  codeBlock: { backgroundColor: base, padding: 14, borderRadius: 14, gap: 6 },
  code: {
    fontFamily: Platform.select({ ios: "Menlo", default: "monospace" }),
    color: lime,
    fontWeight: "600",
    fontSize: 18,
  },
  button: {
    minHeight: 54,
    gap: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 16,
    padding: 12,
  },
  primary: { backgroundColor: lime },
  secondary: { backgroundColor: card, borderColor: line, borderWidth: 1 },
  quiet: { backgroundColor: "transparent" },
  tabs: {
    flexDirection: "row",
    borderRadius: 18,
    padding: 4,
    gap: 4,
    backgroundColor: card,
    borderColor: line,
    borderWidth: 1,
  },
  tab: {
    minHeight: 44,
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 8,
    borderRadius: 14,
  },
  active: { backgroundColor: "#27364e" },
  scanner: {
    width: "100%",
    aspectRatio: 1,
    borderWidth: 2,
    borderColor: lime,
    borderRadius: 24,
    overflow: "hidden",
  },
});

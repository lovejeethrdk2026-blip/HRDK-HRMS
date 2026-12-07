import { StyleSheet, Text, View } from "react-native";
import { radius, space, type, useTheme } from "./theme";

// Company holidays HR set on the ADMIN Holidays page (GET /me/holidays):
// one row per holiday, shared by Home's "Holidays" card and the Holidays screen.

const dateOf = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
};

// Whole days from today to the holiday (0 = today, negative = gone).
export const daysUntil = (iso, todayIso) => Math.round((dateOf(iso) - dateOf(todayIso)) / 864e5);

// Holidays from today on, oldest first.
export const upcomingHolidays = (list, todayIso) => (list || []).filter((h) => h.date >= todayIso);

function whenText(days) {
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days < 0) return "";
  if (days < 60) return `in ${days} days`;
  return `in ${Math.round(days / 30)} months`;
}

// Date tile (25 / Dec), name, weekday, and how far off it is.
export function HolidayRow({ holiday, todayIso, last }) {
  const c = useTheme();
  const date = dateOf(holiday.date);
  const days = daysUntil(holiday.date, todayIso);
  const past = days < 0;
  const soon = days >= 0 && days <= 7;
  const weekday = date.toLocaleDateString("en-IN", { weekday: "long" });
  const full = date.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
  return (
    <View
      style={[styles.row, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border }, past && { opacity: 0.5 }]}
      accessible
      accessibilityLabel={`${holiday.name}, ${weekday} ${full}${past ? ", gone" : `, ${whenText(days)}`}`}
    >
      <View style={[styles.tile, { backgroundColor: past ? c.sunk : c.holidaySoft }]}>
        <Text style={[type.heading, type.figure, { color: past ? c.muted : c.holiday, lineHeight: 22 }]}>{date.getDate()}</Text>
        <Text style={[type.small, { color: past ? c.muted : c.holiday, fontWeight: "700" }]}>{date.toLocaleDateString("en-IN", { month: "short" })}</Text>
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[type.body, { color: c.text, fontWeight: "600" }]} numberOfLines={2}>
          {holiday.name}
        </Text>
        <Text style={[type.small, { color: c.muted }]}>{weekday}</Text>
      </View>
      {past ? null : (
        <Text style={[type.small, { color: soon ? c.holiday : c.faint, fontWeight: soon ? "700" : "600" }]}>{whenText(days)}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md, minHeight: 64 },
  tile: { width: 46, height: 48, borderRadius: radius.inner, alignItems: "center", justifyContent: "center" }
});

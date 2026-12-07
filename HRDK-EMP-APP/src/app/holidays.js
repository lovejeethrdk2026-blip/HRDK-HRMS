import { Text } from "react-native";
import { getHolidays } from "../api/me";
import { HolidayRow, upcomingHolidays } from "../ui/Holidays";
import { Card, Empty, ErrorText, LoadingCards, Screen, Section } from "../ui/components";
import { useLoad } from "../ui/useLoad";
import { type, useTheme } from "../ui/theme";

const pad = (n) => String(n).padStart(2, "0");
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// Holidays: every company holiday HR set on the ADMIN Holidays page, this year
// and next, by year. Gone ones are faded. A Holidays page save reloads it
// (live area "attendance", server/live/appLive.js).
export default function Holidays() {
  const c = useTheme();
  const { data, error, loading, reload } = useLoad(getHolidays, [], { live: ["attendance"] });
  const todayIso = isoOf(new Date());
  const list = data || [];
  const years = [...new Set(list.map((h) => h.date.slice(0, 4)))];
  const left = upcomingHolidays(list, todayIso).filter((h) => h.date.startsWith(todayIso.slice(0, 4))).length;

  return (
    <Screen refreshing={loading} onRefresh={reload}>
      <ErrorText error={error} />
      {!data && loading ? (
        <LoadingCards count={2} />
      ) : !list.length ? (
        <Card>
          <Empty icon="sunny-outline" title="No holidays yet" text="Company holidays show here once HR adds them." />
        </Card>
      ) : (
        years.map((year) => {
          const rows = list.filter((h) => h.date.startsWith(year));
          const thisYear = year === todayIso.slice(0, 4);
          return (
            <Section
              key={year}
              title={year}
              right={
                <Text style={[type.label, { color: c.muted }]}>
                  {thisYear ? `${left} of ${rows.length} to come` : `${rows.length} holiday${rows.length > 1 ? "s" : ""}`}
                </Text>
              }
            >
              <Card padded={false}>
                {rows.map((h, i) => (
                  <HolidayRow key={h.date} holiday={h} todayIso={todayIso} last={i === rows.length - 1} />
                ))}
              </Card>
            </Section>
          );
        })
      )}
      <Text style={[type.small, { color: c.faint, textAlign: "center" }]}>Company holidays set by HR: a paid day off for everyone.</Text>
    </Screen>
  );
}

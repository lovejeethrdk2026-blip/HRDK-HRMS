import { useState } from "react";
import { Alert, Image, Linking, Platform, StyleSheet, Text, View } from "react-native";
import { Stack, useLocalSearchParams } from "expo-router";
import { getPayslip, getPayslipPdfLink } from "../../api/me";
import { API_URL, DEMO } from "../../api/client";
import { Button, ErrorText, LoadingCards, monthName, rupees, Screen } from "../../ui/components";
import { useLoad } from "../../ui/useLoad";
import { elevation, radius, space, type, useTheme } from "../../ui/theme";

const LOGO = require("../../assets/logo.png");

// One month's payslip, drawn as one paper slip: HRDK header with the month,
// paid in hand and how earnings split into pay and deductions, a tear line,
// then days, earnings and deductions as tables, and net pay at the foot.
export default function Payslip() {
  const c = useTheme();
  const { month } = useLocalSearchParams();
  const { data, error, loading } = useLoad(() => getPayslip(month), [month], { live: ["payslip"] });
  const kept = data && data.totalEarnings ? data.net / data.totalEarnings : 1;
  const [opening, setOpening] = useState(false);
  // Header band: HRDK blue with white text; on the dark theme a deep blue with light ink.
  const headBg = c.dark ? c.brandSoft : c.brand;
  const headFg = c.dark ? c.brandInk : "#FFFFFF";

  // The server builds the PDF (BC365 slip layout); the phone's browser
  // downloads it through a signed 10-minute link.
  async function downloadPdf() {
    setOpening(true);
    try {
      const { path } = await getPayslipPdfLink(month);
      await Linking.openURL(`${API_URL}${path}`);
    } catch (err) {
      const message = err.message || String(err);
      if (Platform.OS === "web") window.alert(`Couldn't download the payslip\n\n${message}`);
      else Alert.alert("Couldn't download the payslip", message);
    } finally {
      setOpening(false);
    }
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: monthName(month) }} />
      <ErrorText error={error} />
      {!data && loading ? (
        <LoadingCards count={2} />
      ) : data ? (
        <>
          <View style={[styles.slip, { backgroundColor: c.card }, elevation(c, 2)]}>
            <View style={[styles.head, { backgroundColor: headBg }]}>
              <View style={styles.logo}>
                <Image source={LOGO} style={styles.logoImg} resizeMode="contain" accessibilityLabel="HRDK" />
              </View>
              <View style={{ flex: 1, gap: 1 }}>
                <Text style={[type.label, styles.caps, { color: headFg, opacity: 0.8 }]}>Salary slip</Text>
                <Text style={[type.title, { color: headFg }]} accessibilityRole="header">
                  {monthName(month)}
                </Text>
              </View>
              {data.source === "bc365" ? (
                <View style={[styles.tag, { borderColor: headFg }]}>
                  <Text style={[type.small, { color: headFg, fontWeight: "700" }]}>from BC365</Text>
                </View>
              ) : null}
            </View>

            <View style={styles.netBlock}>
              <Text style={[type.label, styles.caps, { color: c.muted }]}>Paid in hand</Text>
              <Text style={[type.hero, type.figure, { color: c.gold }]}>{rupees(data.net)}</Text>
              {data.salaryTypes?.length ? (
                <Text style={[type.small, { color: c.muted }]}>Paid as {data.salaryTypes.join(" and ").toLowerCase()}</Text>
              ) : null}
              <View style={[styles.split, { backgroundColor: c.sunk }]}>
                <View style={{ flex: kept, backgroundColor: c.gold }} />
                <View style={{ flex: Math.max(0, 1 - kept), backgroundColor: c.bad, opacity: 0.55 }} />
              </View>
              <View style={styles.legend}>
                <Legend color={c.gold} label="Earned" value={rupees(data.totalEarnings)} />
                <Legend color={c.bad} label="Deducted" value={rupees(data.totalDeductions)} />
              </View>
            </View>

            <TearLine />

            {data.days ? (
              <Block title="Days">
                <View style={styles.days}>
                  <Day label="Days in month" value={data.days.daysInMonth} />
                  <Day label="Paid days" value={data.days.paidDays} strong />
                  <Day label="Present" value={data.days.present} />
                  {data.days.halfDays ? <Day label="Half days" value={data.days.halfDays} /> : null}
                  <Day label="Weekly off" value={data.days.weeklyOffs} />
                  {data.days.holidays ? <Day label="Holidays" value={data.days.holidays} /> : null}
                  {data.days.leaveDays ? <Day label="Leave (paid)" value={data.days.leaveDays} /> : null}
                  <Day label="Absent (not paid)" value={data.days.absent} bad />
                </View>
              </Block>
            ) : null}

            <Block title="Earnings" right="Amount">
              {data.earnings.map((r, i) => (
                <Line key={r.label} label={r.label} amount={r.amount} first={i === 0} />
              ))}
              <Total label="Total earned" amount={data.totalEarnings} />
            </Block>

            <Block title="Deductions" right="Amount">
              {data.deductions.length ? (
                data.deductions.map((r, i) => <Line key={r.label} label={r.label} amount={r.amount} minus first={i === 0} />)
              ) : (
                <Text style={[type.body, { color: c.muted, paddingVertical: space.sm }]}>No deductions this month.</Text>
              )}
              <Total label="Total deducted" amount={data.totalDeductions} minus />
            </Block>

            <View style={[styles.foot, { backgroundColor: c.goldSoft }]}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[type.label, styles.caps, { color: c.gold, fontWeight: "700" }]}>Net pay</Text>
                <Text style={[type.small, type.figure, { color: c.muted }]}>
                  {rupees(data.totalEarnings)} − {rupees(data.totalDeductions)}
                </Text>
              </View>
              <Text style={[type.title, type.figure, { color: c.text }]}>{rupees(data.net)}</Text>
            </View>
          </View>

          {DEMO ? null : <Button title="Download PDF payslip" icon="download-outline" onPress={downloadPdf} loading={opening} />}

          <Text style={[type.small, { color: c.faint, textAlign: "center" }]}>Question about this payslip? Use Chat on the Me tab.</Text>
        </>
      ) : null}
    </Screen>
  );
}

// A section of the slip: small capital heading (and column name on the right), then rows.
function Block({ title, right, children }) {
  const c = useTheme();
  return (
    <View style={styles.block}>
      <View style={[styles.blockHead, { borderBottomColor: c.border }]}>
        <Text style={[type.small, styles.caps, { color: c.muted, fontWeight: "700" }]} accessibilityRole="header">
          {title}
        </Text>
        {right ? <Text style={[type.small, styles.caps, { color: c.faint, fontWeight: "700" }]}>{right}</Text> : null}
      </View>
      {children}
    </View>
  );
}

// A days count in a small tile (counts, not rupees).
function Day({ label, value, strong, bad }) {
  const c = useTheme();
  const n = Math.round((Number(value) || 0) * 100) / 100;
  const tone = bad && n ? c.bad : strong ? c.brand : c.text;
  return (
    <View style={[styles.day, { backgroundColor: bad && n ? c.badSoft : strong ? c.brandSoft : c.sunk }]}>
      <Text style={[type.heading, type.figure, { color: tone }]}>{String(n)}</Text>
      <Text style={[type.small, { color: c.muted }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

function Line({ label, amount, minus, first }) {
  const c = useTheme();
  return (
    <View style={[styles.line, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border }]}>
      <Text style={[type.body, { color: c.text, flex: 1 }]}>{label}</Text>
      <Text style={[type.body, type.figure, { color: minus ? c.bad : c.text, fontWeight: "600" }]}>
        {minus ? "−" : ""}
        {rupees(amount)}
      </Text>
    </View>
  );
}

function Total({ label, amount, minus }) {
  const c = useTheme();
  return (
    <View style={[styles.total, { backgroundColor: minus ? c.badSoft : c.sunk }]}>
      <Text style={[type.heading, { color: minus ? c.bad : c.text }]}>{label}</Text>
      <Text style={[type.heading, type.figure, { color: minus ? c.bad : c.text }]}>
        {minus ? "−" : ""}
        {rupees(amount)}
      </Text>
    </View>
  );
}

function Legend({ color, label, value }) {
  const c = useTheme();
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
        <Text style={[type.small, { color: c.muted }]}>{label}</Text>
      </View>
      <Text style={[type.heading, type.figure, { color: c.text }]}>{value}</Text>
    </View>
  );
}

// Dashed tear line with a half-circle bite on each edge, like a printed slip.
function TearLine() {
  const c = useTheme();
  return (
    <View style={styles.tear} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={[styles.bite, { left: -NOTCH / 2, backgroundColor: c.bg }]} />
      <View style={[styles.dash, { borderColor: c.border }]} />
      <View style={[styles.bite, { right: -NOTCH / 2, backgroundColor: c.bg }]} />
    </View>
  );
}

const NOTCH = 22;
const PAD = space.lg + 2;

const styles = StyleSheet.create({
  slip: { borderRadius: radius.card },
  head: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    padding: PAD,
    borderTopLeftRadius: radius.card,
    borderTopRightRadius: radius.card
  },
  logo: { width: 44, height: 44, borderRadius: 22, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" },
  logoImg: { width: 30, height: 30 },
  tag: { borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 3, opacity: 0.9 },
  caps: { textTransform: "uppercase", letterSpacing: 0.8 },
  netBlock: { padding: PAD, paddingBottom: space.md, gap: space.sm },
  split: { flexDirection: "row", height: 10, borderRadius: radius.pill, overflow: "hidden", marginTop: space.xs },
  legend: { flexDirection: "row", gap: space.md },
  tear: { height: NOTCH, justifyContent: "center" },
  bite: { position: "absolute", top: 0, width: NOTCH, height: NOTCH, borderRadius: NOTCH / 2 },
  dash: { marginHorizontal: NOTCH / 2 + space.xs, borderTopWidth: 1.5, borderStyle: "dashed" },
  block: { paddingHorizontal: PAD, paddingTop: space.md, paddingBottom: space.sm, gap: 2 },
  blockHead: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingBottom: space.sm, marginBottom: 2, borderBottomWidth: 1 },
  days: { flexDirection: "row", flexWrap: "wrap", gap: space.sm, paddingTop: space.xs },
  day: { width: "31%", flexGrow: 1, borderRadius: radius.inner - 4, paddingVertical: space.sm, paddingHorizontal: space.sm, gap: 1 },
  line: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: space.md, minHeight: 40 },
  total: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: space.xs,
    paddingVertical: space.sm + 2,
    paddingHorizontal: space.md,
    borderRadius: radius.inner - 4
  },
  foot: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    marginTop: space.md,
    padding: PAD,
    borderBottomLeftRadius: radius.card,
    borderBottomRightRadius: radius.card
  }
});

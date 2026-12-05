import { useState } from "react";
import { Alert, Linking, Platform, StyleSheet, Text, View } from "react-native";
import { Stack, useLocalSearchParams } from "expo-router";
import { getPayslip, getPayslipPdfLink } from "../../api/me";
import { API_URL, DEMO } from "../../api/client";
import { Button, Card, ErrorText, LoadingCards, monthName, rupees, Screen, Section } from "../../ui/components";
import { useLoad } from "../../ui/useLoad";
import { radius, space, type, useTheme } from "../../ui/theme";

// One month's payslip, read like a receipt: paid in hand on top, a bar showing
// how earnings split into pay and deductions, then each line.
export default function Payslip() {
  const c = useTheme();
  const { month } = useLocalSearchParams();
  const { data, error, loading } = useLoad(() => getPayslip(month), [month], { live: ["payslip"] });
  const kept = data && data.totalEarnings ? data.net / data.totalEarnings : 1;
  const [opening, setOpening] = useState(false);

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
          <Card tone="gold">
            <Text style={[type.label, { color: c.gold, fontWeight: "700" }]}>Paid in hand</Text>
            <Text style={[type.hero, type.figure, { color: c.text }]}>{rupees(data.net)}</Text>
            <View style={[styles.split, { backgroundColor: c.card }]}>
              <View style={{ flex: kept, backgroundColor: c.gold }} />
              <View style={{ flex: Math.max(0, 1 - kept), backgroundColor: c.badSoft }} />
            </View>
            <View style={styles.legend}>
              <Legend color={c.gold} label="Earned" value={rupees(data.totalEarnings)} />
              <Legend color={c.bad} label="Deducted" value={rupees(data.totalDeductions)} />
            </View>
            {data.salaryTypes?.length || data.source === "bc365" ? (
              <Text style={[type.small, { color: c.muted }]}>
                {[
                  data.salaryTypes?.length ? `Paid as ${data.salaryTypes.join(" and ").toLowerCase()}` : "",
                  data.source === "bc365" ? "from BC365" : ""
                ]
                  .filter(Boolean)
                  .join(", ")}
              </Text>
            ) : null}
          </Card>

          {data.days ? (
            <Section title="Days">
              <Card>
                <Line label="Days in month" amount={data.days.daysInMonth} plain />
                <Line label="Paid days" amount={data.days.paidDays} plain />
                <Line label="Present" amount={data.days.present} plain />
                {data.days.halfDays ? <Line label="Half days" amount={data.days.halfDays} plain /> : null}
                <Line label="Weekly off" amount={data.days.weeklyOffs} plain />
                {data.days.holidays ? <Line label="Holidays" amount={data.days.holidays} plain /> : null}
                {data.days.leaveDays ? <Line label="Leave (paid)" amount={data.days.leaveDays} plain /> : null}
                <Line label="Absent (not paid)" amount={data.days.absent} plain />
              </Card>
            </Section>
          ) : null}

          <Section title="Earnings">
            <Card>
              {data.earnings.map((r) => (
                <Line key={r.label} label={r.label} amount={r.amount} />
              ))}
              <Total label="Total earned" amount={data.totalEarnings} />
            </Card>
          </Section>

          <Section title="Deductions">
            <Card>
              {data.deductions.length ? (
                data.deductions.map((r) => <Line key={r.label} label={r.label} amount={r.amount} minus />)
              ) : (
                <Text style={[type.body, { color: c.muted }]}>No deductions this month.</Text>
              )}
              <Total label="Total deducted" amount={data.totalDeductions} minus />
            </Card>
          </Section>

          {DEMO ? null : <Button title="Download PDF payslip" icon="download-outline" onPress={downloadPdf} loading={opening} />}

          <Text style={[type.small, { color: c.faint, textAlign: "center" }]}>Question about this payslip? Use Chat on the Me tab.</Text>
        </>
      ) : null}
    </Screen>
  );
}

// plain: a count (days), not rupees.
function Line({ label, amount, minus, plain }) {
  const c = useTheme();
  return (
    <View style={styles.line}>
      <Text style={[type.body, { color: c.text }]}>{label}</Text>
      <Text style={[type.body, type.figure, { color: minus ? c.bad : c.text, fontWeight: "600" }]}>
        {minus ? "−" : ""}
        {plain ? String(Math.round((Number(amount) || 0) * 100) / 100) : rupees(amount)}
      </Text>
    </View>
  );
}

function Total({ label, amount, minus }) {
  const c = useTheme();
  return (
    <View style={[styles.total, { borderTopColor: c.border }]}>
      <Text style={[type.heading, { color: c.text }]}>{label}</Text>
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

const styles = StyleSheet.create({
  split: { flexDirection: "row", height: 10, borderRadius: radius.pill, overflow: "hidden" },
  legend: { flexDirection: "row", gap: space.md },
  line: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", minHeight: 28 },
  total: { flexDirection: "row", justifyContent: "space-between", borderTopWidth: StyleSheet.hairlineWidth, borderStyle: "dashed", paddingTop: space.md }
});

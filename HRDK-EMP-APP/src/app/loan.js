import { useCallback, useState } from "react";
import { Alert, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { cancelLoan, getLoans } from "../api/me";
import { Button, Card, Empty, ErrorText, LoadingCards, monthName, Pill, rupees, Screen, Section, STATUS_TONE } from "../ui/components";
import { useLoad } from "../ui/useLoad";
import { radius, space, type, useTheme } from "../ui/theme";

const ask = (title, message) =>
  Platform.OS === "web"
    ? Promise.resolve(window.confirm(`${title}\n\n${message}`))
    : new Promise((resolve) =>
        Alert.alert(title, message, [
          { text: "Keep it", style: "cancel", onPress: () => resolve(false) },
          { text: "Cancel request", style: "destructive", onPress: () => resolve(true) }
        ])
      );

const STATUS_WORD = { Pending: "Waiting for approval", Approved: "Approved", Rejected: "Not approved", Cancelled: "Cancelled" };
// "14 Nov 2026" in the phone's own time.
const dateOf = (at) => (at ? new Date(at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");

// Loan (Me > Loan): every loan request with where it stands, and "Ask for a
// loan" pinned at the bottom. HR approves or rejects on the ADMIN Employee
// Loan page; the screen reloads by itself when they do (live "loans").
export default function Loan() {
  const { data, error, loading, reload } = useLoad(getLoans, [], { live: ["loans"] });

  // Back from Ask for a loan: show the new request.
  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload])
  );

  async function askCancel(loan) {
    const ok = await ask("Cancel this loan request?", `${rupees(loan.amount)} over ${loan.months} month${loan.months === 1 ? "" : "s"}`);
    if (!ok) return;
    try {
      await cancelLoan(loan._id);
      reload();
    } catch (err) {
      if (Platform.OS === "web") window.alert(err.message);
      else Alert.alert("Couldn't cancel", err.message);
    }
  }

  const requests = data?.requests || [];
  const pending = requests.filter((r) => r.status === "Pending");
  // Money given and not fully paid back yet.
  const running = requests.filter((r) => r.state?.stage === "Running");
  const history = requests.filter((r) => r.status !== "Pending" && r.state?.stage !== "Running");

  return (
    <Screen
      refreshing={loading}
      onRefresh={reload}
      footer={data && !pending.length ? <Button title="Ask for a loan" icon="add" onPress={() => router.push("/apply-loan")} /> : null}
    >
      <ErrorText error={error} />
      {!data && loading ? (
        <LoadingCards count={2} />
      ) : (
        <>
          {pending.length > 0 && (
            <Section title="Waiting for approval" note="You can send a new request once HR has answered this one.">
              {pending.map((loan) => (
                <LoanCard key={loan._id} loan={loan} onCancel={() => askCancel(loan)} />
              ))}
            </Section>
          )}

          {running.length > 0 && (
            <Section title={running.length === 1 ? "Your loan" : "Your loans"}>
              {running.map((loan) => (
                <LoanCard key={loan._id} loan={loan} />
              ))}
            </Section>
          )}

          <Section title="History">
            {history.length ? (
              history.map((loan) => <LoanCard key={loan._id} loan={loan} />)
            ) : (
              <Card>
                <Empty icon="cash-outline" title={running.length || pending.length ? "No older loans" : "No loan requests yet"} text="Loans you ask for show here with HR's answer." />
              </Card>
            )}
          </Section>
        </>
      )}
    </Screen>
  );
}

function LoanCard({ loan, onCancel }) {
  const c = useTheme();
  const tone = STATUS_TONE[loan.status] || "muted";
  // Balance and EMIs; missing from a server not updated yet.
  const state = loan.state && loan.state.stage !== "To pay" ? loan.state : null;
  const closed = state?.stage === "Closed";
  const approved = loan.status === "Approved";
  const amount = approved ? loan.approvedAmount : loan.amount;
  const months = approved ? loan.approvedMonths : loan.months;
  const emi = approved ? loan.approvedEmi : loan.emi;
  return (
    <Card style={{ paddingLeft: space.lg + 6 }}>
      <View style={[styles.stripe, { backgroundColor: tone === "muted" ? c.border : c[tone] }]} />
      <View style={styles.head}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[type.title, type.figure, { color: c.text }]}>{rupees(amount)}</Text>
          <Text style={[type.label, { color: c.muted }]}>Asked on {dateOf(loan.createdAt)}</Text>
        </View>
        <View style={[styles.emi, { backgroundColor: c.sunk }]}>
          <Text style={[type.heading, type.figure, { color: c.text }]}>{rupees(emi)}</Text>
          <Text style={[type.small, { color: c.muted }]}>
            a month × {months}
          </Text>
        </View>
      </View>
      {approved && (loan.approvedAmount !== loan.amount || loan.approvedMonths !== loan.months) ? (
        <Text style={[type.label, { color: c.muted }]}>
          You asked for {rupees(loan.amount)} over {loan.months} month{loan.months === 1 ? "" : "s"}.
        </Text>
      ) : null}
      {state ? <LoanProgress state={state} /> : null}
      {approved && loan.startMonth && !state ? (
        <Text style={[type.label, { color: c.text }]}>EMI is cut from your salary from {monthName(loan.startMonth)}.</Text>
      ) : null}
      {loan.reason ? <Text style={[type.body, { color: c.text }]}>{loan.reason}</Text> : null}
      <Pill text={closed ? "Fully paid back" : state ? "Running" : STATUS_WORD[loan.status] || loan.status} tone={tone} />
      {loan.remarks ? <Text style={[type.label, { color: c.muted }]}>Note: {loan.remarks}</Text> : null}
      {onCancel ? <Button title="Cancel request" kind="danger" onPress={onCancel} /> : null}
    </Card>
  );
}

const EMI_TONE = { Paid: "good", "Part paid": "warn", Skipped: "muted", "Not recorded": "warn", Due: "warn", Upcoming: "muted" };
const EMI_WORD = { "Not recorded": "Not yet recorded", Due: "This month" };

// How much is paid back, what is left, and the month-by-month list on tap.
function LoanProgress({ state }) {
  const c = useTheme();
  const [open, setOpen] = useState(false);
  const part = state.amount ? Math.min(state.paid / state.amount, 1) : 0;
  return (
    <View style={{ gap: space.sm }}>
      <View style={styles.between}>
        <Text style={[type.label, { color: c.muted }]}>Paid back {rupees(state.paid)}</Text>
        <Text style={[type.label, type.figure, { color: c.text }]}>Left {rupees(state.balance)}</Text>
      </View>
      <View style={[styles.track, { backgroundColor: c.sunk }]} accessibilityLabel={`${Math.round(part * 100)} percent paid back`}>
        <View style={[styles.fill, { width: `${part * 100}%`, backgroundColor: c.good }]} />
      </View>
      {state.stage === "Running" && state.nextMonth ? (
        <Text style={[type.label, { color: c.text }]}>
          {state.emisLeft} EMI{state.emisLeft === 1 ? "" : "s"} left, last in {monthName(state.lastMonth)}.
        </Text>
      ) : null}
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }} style={styles.toggle}>
        <Text style={[type.label, { color: c.brand }]}>{open ? "Hide EMIs" : "See all EMIs"}</Text>
      </Pressable>
      {open
        ? state.schedule.map((row) => (
            <View key={row.paymentId || `${row.type}-${row.month}`} style={[styles.row, { borderTopColor: c.border }]}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[type.label, { color: c.text }]}>
                  {monthName(row.month)}
                  {row.type === "Extra" ? " (extra payment)" : ""}
                </Text>
                {row.note ? <Text style={[type.small, { color: c.muted }]}>{row.note}</Text> : null}
              </View>
              {row.status === "Skipped" ? null : <Text style={[type.label, type.figure, { color: c.text }]}>{rupees(row.amount)}</Text>}
              <Pill text={EMI_WORD[row.status] || row.status} tone={EMI_TONE[row.status] || "muted"} />
            </View>
          ))
        : null}
    </View>
  );
}

const styles = StyleSheet.create({
  between: { flexDirection: "row", justifyContent: "space-between", gap: space.md },
  track: { height: 8, borderRadius: 4, overflow: "hidden" },
  fill: { height: 8, borderRadius: 4 },
  toggle: { minHeight: 44, justifyContent: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: space.sm, borderTopWidth: StyleSheet.hairlineWidth, paddingVertical: space.sm },
  stripe: { position: "absolute", left: 0, top: 14, bottom: 14, width: 4, borderTopRightRadius: 4, borderBottomRightRadius: 4 },
  head: { flexDirection: "row", alignItems: "center", gap: space.md },
  emi: { borderRadius: radius.inner, paddingVertical: 6, paddingHorizontal: space.md, alignItems: "center" }
});

import { useCallback } from "react";
import { Alert, Platform, StyleSheet, Text, View } from "react-native";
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
  const history = requests.filter((r) => r.status !== "Pending");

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

          <Section title="History">
            {history.length ? (
              history.map((loan) => <LoanCard key={loan._id} loan={loan} />)
            ) : (
              <Card>
                <Empty icon="cash-outline" title="No loan requests yet" text="Loans you ask for show here with HR's answer." />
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
      {approved && loan.startMonth ? (
        <Text style={[type.label, { color: c.text }]}>EMI is cut from your salary from {monthName(loan.startMonth)}.</Text>
      ) : null}
      {loan.reason ? <Text style={[type.body, { color: c.text }]}>{loan.reason}</Text> : null}
      <Pill text={STATUS_WORD[loan.status] || loan.status} tone={tone} />
      {loan.remarks ? <Text style={[type.label, { color: c.muted }]}>Note: {loan.remarks}</Text> : null}
      {onCancel ? <Button title="Cancel request" kind="danger" onPress={onCancel} /> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  stripe: { position: "absolute", left: 0, top: 14, bottom: 14, width: 4, borderTopRightRadius: 4, borderBottomRightRadius: 4 },
  head: { flexDirection: "row", alignItems: "center", gap: space.md },
  emi: { borderRadius: radius.inner, paddingVertical: 6, paddingHorizontal: space.md, alignItems: "center" }
});

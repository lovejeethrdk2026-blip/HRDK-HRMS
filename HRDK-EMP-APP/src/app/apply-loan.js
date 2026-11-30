import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { applyLoan, getLoans } from "../api/me";
import { Button, Card, ErrorText, Field, LoadingCards, rupees, Screen, Section, tap } from "../ui/components";
import { useLoad } from "../ui/useLoad";
import { radius, space, type, useTheme } from "../ui/theme";

// Months the employee can pick to pay back in (HR can still change it).
const MONTH_CHOICES = [3, 6, 9, 12, 18, 24];

// Ask for a loan: amount, how many months to pay it back, the reason. The
// summary shows the EMI a month. Send goes to HR as "Waiting for approval"
// (ADMIN Employee Loan page).
export default function ApplyLoan() {
  const c = useTheme();
  const { data, error: loadError } = useLoad(getLoans, []);
  const limits = data?.limits || { minAmount: 500, maxAmount: 500000, maxMonths: 36 };
  const [amountText, setAmountText] = useState("");
  const [months, setMonths] = useState(6);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [amountError, setAmountError] = useState("");
  const [reasonError, setReasonError] = useState("");

  const amount = Number(amountText.replace(/[^\d]/g, "")) || 0;
  const emi = amount ? Math.ceil(amount / months) : 0;
  const choices = MONTH_CHOICES.filter((m) => m <= limits.maxMonths);

  async function submit() {
    let bad = false;
    if (amount < limits.minAmount || amount > limits.maxAmount) {
      setAmountError(`Enter an amount from ${rupees(limits.minAmount)} to ${rupees(limits.maxAmount)}`);
      bad = true;
    }
    if (!reason.trim()) {
      setReasonError("Write why you need the loan");
      bad = true;
    }
    if (bad) return;
    setSaving(true);
    setError("");
    try {
      await applyLoan({ amount, months, reason: reason.trim() });
      router.back();
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <Screen footer={data ? <Button title="Send to HR" icon="send" onPress={submit} loading={saving} /> : null}>
      <ErrorText error={loadError} />
      {!data && !loadError ? (
        <LoadingCards count={2} />
      ) : (
        <>
          <Field
            label="Amount (₹)"
            placeholder={`For example: 20000`}
            value={amountText}
            onChangeText={(t) => {
              setAmountText(t.replace(/[^\d]/g, "").slice(0, 7));
              if (amountError) setAmountError("");
            }}
            keyboardType="number-pad"
            inputMode="numeric"
            icon="cash-outline"
            error={amountError}
            hint={`From ${rupees(limits.minAmount)} to ${rupees(limits.maxAmount)}`}
          />

          <Section title="Pay back in">
            <View style={styles.months}>
              {choices.map((m) => {
                const on = m === months;
                return (
                  <Pressable
                    key={m}
                    onPress={() => {
                      tap();
                      setMonths(m);
                    }}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    style={[styles.month, { backgroundColor: on ? c.brand : c.card, borderColor: on ? c.brand : c.border }]}
                  >
                    <Text style={[type.heading, type.figure, { color: on ? "#FFFFFF" : c.text }]}>{m}</Text>
                    <Text style={[type.small, { color: on ? "rgba(255,255,255,0.85)" : c.muted }]}>months</Text>
                  </Pressable>
                );
              })}
            </View>
          </Section>

          <Field
            label="Reason"
            placeholder="For example: medical bills, house repair, wedding"
            value={reason}
            onChangeText={(t) => {
              setReason(t);
              if (reasonError) setReasonError("");
            }}
            multiline
            maxLength={500}
            error={reasonError}
          />

          <Card tone="brand">
            <View style={styles.summary}>
              <Ionicons name="calculator-outline" size={22} color={c.brand} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[type.heading, { color: c.brandInk }]}>{emi ? `${rupees(emi)} a month` : "EMI a month"}</Text>
                <Text style={[type.small, { color: c.brandInk, opacity: 0.85 }]}>
                  {amount ? `${rupees(amount)} over ${months} months, cut from your salary. ` : ""}HR may change the amount or months when approving.
                </Text>
              </View>
            </View>
          </Card>

          <ErrorText error={error} />
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  months: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  month: { flexBasis: "30%", flexGrow: 1, borderWidth: 1.5, borderRadius: radius.inner, paddingVertical: space.md, alignItems: "center", gap: 2, minHeight: 64 },
  summary: { flexDirection: "row", alignItems: "center", gap: space.md }
});

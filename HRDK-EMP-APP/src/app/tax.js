import { useEffect, useMemo, useState } from "react";
import { Alert, Platform, StyleSheet, Text, View } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import { Ionicons } from "@expo/vector-icons";
import { getMyTax, saveMyTax, uploadTaxProof } from "../api/me";
import { Button, Card, ErrorText, Field, ListRow, LoadingCards, monthName, Pill, Row, rupees, Screen, Section, Segmented, tap } from "../ui/components";
import { useLoad } from "../ui/useLoad";
import { radius, space, type, useTheme } from "../ui/theme";

// Me > Income Tax: my tax and TDS for the year, worked out by HR's TDS Working
// (server/tax/myTax.js), and my declaration: regime, details, investments and
// rent, each with its proof. HR verifies or rejects each proof on ADMIN
// Income Tax > Tax Declarations; the screen reloads when they do (live "tax").

const STATUS = {
  Declared: { word: "No proof yet", tone: "muted" },
  Submitted: { word: "Proof sent, HR checking", tone: "warn" },
  Verified: { word: "Verified by HR", tone: "good" },
  Rejected: { word: "Rejected", tone: "bad" }
};
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DMY = /^(\d{2})-(\d{2})-(\d{4})$/;
const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const digits = (t, max = 9) => String(t ?? "").replace(/[^\d]/g, "").slice(0, max);
let nextKey = 1;

const notify = (title, message) => (Platform.OS === "web" ? window.alert(`${title}\n\n${message}`) : Alert.alert(title, message));

// The form, from what the server sent.
function formOf(view) {
  const d = view?.declaration;
  return {
    regime: d?.regime || "",
    dob: d?.dob || "",
    metro: d?.metro || "",
    parentsSenior: Boolean(d?.parentsSenior),
    landlordName: d?.landlordName || "",
    landlordPan: d?.landlordPan || "",
    prevName: d?.prevEmployer?.name || "",
    prevGross: d?.prevEmployer?.gross ? String(d.prevEmployer.gross) : "",
    prevPt: d?.prevEmployer?.pt ? String(d.prevEmployer.pt) : "",
    prevTds: d?.prevEmployer?.tds ? String(d.prevEmployer.tds) : "",
    otherIncome: d?.otherIncome ? String(d.otherIncome) : "",
    items: (d?.items || []).map((it) => ({ ...it, key: nextKey++, declared: String(it.declared || "") }))
  };
}

export default function Tax() {
  const c = useTheme();
  const { data, error: loadError, loading, reload } = useLoad(getMyTax, [], { live: ["tax"] });
  const [view, setView] = useState(null); // latest answer (load, save or upload)
  const [form, setForm] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState("");
  const [error, setError] = useState("");
  const [picking, setPicking] = useState(false); // choosing what a new item is for
  const [showFull, setShowFull] = useState(false); // no-tax employee asked for the full screen
  const [showOther, setShowOther] = useState(false); // no-tax screen: "worked elsewhere / other income"

  // A fresh answer replaces the form unless the employee is in the middle of typing.
  useEffect(() => {
    if (!data) return;
    setView(data);
    if (!dirty) setForm(formOf(data));
  }, [data]);

  const v = view;
  const locked = Boolean(v?.locked);
  const sectionOf = useMemo(() => Object.fromEntries((v?.sections || []).map((s) => [s.key, s])), [v]);
  const set = (k, value) => {
    setForm((f) => ({ ...f, [k]: value }));
    setDirty(true);
  };
  const setItem = (key, k, value) => {
    setForm((f) => ({ ...f, items: f.items.map((it) => (it.key === key ? { ...it, [k]: value } : it)) }));
    setDirty(true);
  };

  function check() {
    if (form.dob && !DMY.test(form.dob)) return "Date of birth: write it as DD-MM-YYYY, for example 05-08-1990";
    if (form.landlordPan && !PAN.test(form.landlordPan)) return "Landlord PAN must look like ABCDE1234F";
    const empty = form.items.find((it) => !(Number(it.declared) > 0));
    if (empty) return `${sectionOf[empty.section]?.old || "Investment"}: enter the amount`;
    return "";
  }

  async function save() {
    const problem = check();
    if (problem) return setError(problem);
    setSaving(true);
    setError("");
    try {
      const next = await saveMyTax({
        regime: form.regime,
        dob: form.dob,
        metro: form.metro,
        parentsSenior: form.parentsSenior,
        landlordName: form.landlordName.trim(),
        landlordPan: form.landlordPan.trim(),
        prevEmployer: { name: form.prevName.trim(), gross: Number(form.prevGross) || 0, pt: Number(form.prevPt) || 0, tds: Number(form.prevTds) || 0 },
        otherIncome: Number(form.otherIncome) || 0,
        items: form.items.map(({ _id, section, item, declared }) => ({ ...(_id && { _id }), section, item: String(item || "").trim(), declared: Number(declared) || 0 }))
      });
      tap();
      setView(next);
      setForm(formOf(next));
      setDirty(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function addProof(it) {
    if (dirty) return notify("Save first", "Save your changes, then add the proof.");
    const picked = await DocumentPicker.getDocumentAsync({ type: ["application/pdf", "image/jpeg", "image/png"], copyToCacheDirectory: true, multiple: false });
    if (picked.canceled || !picked.assets?.length) return;
    setUploading(it._id);
    try {
      const next = await uploadTaxProof(it._id, picked.assets[0]);
      tap();
      setView(next);
      setForm(formOf(next));
    } catch (err) {
      notify("Upload failed", err.message);
    } finally {
      setUploading("");
    }
  }

  if (!form) {
    return (
      <Screen refreshing={loading} onRefresh={reload}>
        <ErrorText error={loadError} />
        {!loadError && <LoadingCards count={3} />}
      </Screen>
    );
  }

  const s = v.summary;
  const regimeShown = form.regime || "new";
  const oldOnly = (key) => sectionOf[key]?.regime === "old";
  const footer = locked ? null : <Button title={dirty ? "Save" : "Saved"} icon="checkmark" onPress={save} loading={saving} disabled={!dirty} />;

  // Salary from another company this year, or other income: these can make
  // tax due, so even the short (no tax) screen offers them.
  const prevJob = (
    <Section title="Previous job this year" note="Only if you worked somewhere else since 1 April (from Form 12B or their payslips).">
      <Card>
        <View style={{ gap: space.md }}>
          <Field label="Company name" value={form.prevName} editable={!locked} onChangeText={(t) => set("prevName", t)} />
          <Field label="Salary there (₹)" keyboardType="number-pad" inputMode="numeric" value={form.prevGross} editable={!locked} onChangeText={(t) => set("prevGross", digits(t))} />
          <Field label="TDS deducted there (₹)" keyboardType="number-pad" inputMode="numeric" value={form.prevTds} editable={!locked} onChangeText={(t) => set("prevTds", digits(t))} />
          <Field label="Professional tax there (₹)" keyboardType="number-pad" inputMode="numeric" value={form.prevPt} editable={!locked} onChangeText={(t) => set("prevPt", digits(t, 5))} />
          <Field label="Other income to be taxed here (₹)" keyboardType="number-pad" inputMode="numeric" value={form.otherIncome} editable={!locked} onChangeText={(t) => set("otherIncome", digits(t))} hint="For example bank interest. Leave empty if none." />
        </View>
      </Card>
    </Section>
  );

  // ----- no tax this year: a short screen -----
  if (v.noTax && !showFull) {
    const hasOther = Boolean(form.prevGross || form.prevTds || form.otherIncome);
    return (
      <Screen refreshing={loading} onRefresh={() => (dirty ? null : reload())} footer={showOther || dirty ? footer : null}>
        <ErrorText error={loadError} />
        <Card tone="good">
          <View style={styles.noTax}>
            <Ionicons name="checkmark-circle" size={28} color={c.good} />
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={[type.heading, { color: c.good }]}>No income tax for you this year</Text>
              <Text style={[type.body, { color: c.text }]}>
                Salary up to {rupees(v.noTaxUpTo)} a year is tax-free (new regime). No TDS is cut from your salary.
              </Text>
              {s ? <Text style={[type.small, { color: c.muted }]}>Your salary this year (FY {v.fy}): {rupees(s.yearGross)}</Text> : null}
            </View>
          </View>
        </Card>

        {showOther || hasOther ? (
          prevJob
        ) : (
          <Card>
            <View style={{ gap: space.sm }}>
              <Text style={[type.body, { color: c.text }]}>Did you work at another company since 1 April, or do you have other income (like bank interest)?</Text>
              <Text style={[type.small, { color: c.muted }]}>Then tax may be due. Tell HR here.</Text>
              <Button kind="secondary" icon="add" title="Yes, add it" onPress={() => setShowOther(true)} disabled={locked} />
            </View>
          </Card>
        )}

        {error ? (
          <Card tone="bad">
            <Text style={[type.body, { color: c.bad }]}>{error}</Text>
          </Card>
        ) : null}
        <Button kind="quiet" title="See full tax details" onPress={() => setShowFull(true)} />
      </Screen>
    );
  }

  return (
    <Screen
      refreshing={loading}
      onRefresh={() => (dirty ? null : reload())}
      footer={footer}
    >
      <ErrorText error={loadError} />
      {locked && (
        <Card tone="warn">
          <Text style={[type.body, { color: c.warn }]}>HR has locked your tax declaration for FY {v.fy}. To change something, ask HR.</Text>
        </Card>
      )}

      {/* ----- my tax this year ----- */}
      {s ? (
        <Card tone="brand" title={`MY TAX · FY ${v.fy}`}>
          <Text style={[type.title, type.figure, { color: c.brandInk }]}>{rupees(s.required)}</Text>
          <Text style={[type.small, { color: c.brandInk, opacity: 0.85 }]}>
            Tax for the year, {s.applied === "old" ? "old" : "new"} regime{s.chosen ? "" : " (default)"} · salary {rupees(s.yearGross)}
          </Text>
          <View style={[styles.split, { backgroundColor: c.card }]}>
            <Row label="Already deducted" value={rupees(s.deducted)} />
            <Row label="Still to deduct" value={rupees(s.remaining)} />
            <Row
              label={v.tdsMonth ? `TDS a month from ${monthName(v.tdsMonth)}` : "TDS a month"}
              value={s.monthsLeft ? `${rupees(s.perMonth)} × ${s.monthsLeft}` : rupees(0)}
              strong
            />
          </View>
          <View style={styles.compare}>
            <RegimeBox label="New regime" amount={s.newTax} best={s.better === "new" && s.saving > 0} c={c} />
            <RegimeBox label="Old regime" amount={s.oldTax} best={s.better === "old" && s.saving > 0} c={c} />
          </View>
        </Card>
      ) : (
        <Card>
          <Text style={[type.body, { color: c.muted }]}>Your salary for this year is not in the payroll yet. Your tax shows here once it is.</Text>
        </Card>
      )}

      {v.notes.length > 0 && (
        <Card padded>
          {v.notes.map((n, i) => (
            <View key={i} style={styles.note}>
              <Ionicons name={n.level === "error" ? "alert-circle" : n.level === "warn" ? "warning-outline" : "information-circle-outline"} size={18} color={n.level === "error" ? c.bad : n.level === "warn" ? c.warn : c.muted} />
              <Text style={[type.small, { color: c.text, flex: 1 }]}>{n.text}</Text>
            </View>
          ))}
        </Card>
      )}

      {/* ----- regime ----- */}
      <Section
        title="Tax regime"
        note="New regime: lower rates, no HRA / 80C / 80D. Old regime: higher rates, but rent, LIC, PPF, mediclaim and home loan interest reduce the tax. Not chosen = new."
      >
        {locked ? (
          <Card>
            <Row label="Regime" value={form.regime ? (form.regime === "old" ? "Old" : "New") : "New (default)"} />
          </Card>
        ) : (
          <Segmented
            options={[
              ["new", "New regime"],
              ["old", "Old regime"]
            ]}
            value={regimeShown}
            onChange={(k) => set("regime", k)}
          />
        )}
      </Section>

      {/* ----- details ----- */}
      <Section title="My details">
        <Card>
          <View style={{ gap: space.md }}>
            <Field label="Date of birth" placeholder="DD-MM-YYYY" value={form.dob} editable={!locked} maxLength={10} onChangeText={(t) => set("dob", t.replace(/[^\d-]/g, ""))} hint="Senior citizens (60+) get a higher limit in the old regime" />
            <Text style={[type.label, { color: c.text, fontWeight: "600" }]}>Rented house in {v.metroCities.join(", ")}?</Text>
            <Segmented
              options={[
                ["Yes", "Yes (HRA 50%)"],
                ["No", "No (HRA 40%)"]
              ]}
              value={form.metro}
              onChange={(k) => !locked && set("metro", k)}
            />
            <Field label="Landlord name" value={form.landlordName} editable={!locked} onChangeText={(t) => set("landlordName", t)} />
            <Field
              label="Landlord PAN"
              placeholder="ABCDE1234F"
              autoCapitalize="characters"
              maxLength={10}
              value={form.landlordPan}
              editable={!locked}
              onChangeText={(t) => set("landlordPan", t.toUpperCase())}
              hint={`Needed when rent is above ${rupees(v.landlordPanRent)} a year`}
            />
            <Text style={[type.label, { color: c.text, fontWeight: "600" }]}>Is a parent 60 or older? (mediclaim limit)</Text>
            <Segmented
              options={[
                ["yes", "Yes"],
                ["no", "No"]
              ]}
              value={form.parentsSenior ? "yes" : "no"}
              onChange={(k) => !locked && set("parentsSenior", k === "yes")}
            />
          </View>
        </Card>
      </Section>

      {prevJob}

      {/* ----- investments and rent ----- */}
      <Section
        title="Investments and rent"
        note={`Add each one and its proof (PDF or photo). Until ${MONTHS[v.proofCutoffMonth - 1]} the amount you declare counts; after that only proofs HR has verified count.`}
      >
        {form.items.map((it) => {
          const sec = sectionOf[it.section];
          const st = STATUS[it.status] || STATUS.Declared;
          const verified = it.status === "Verified";
          return (
            <Card key={it.key}>
              <View style={{ gap: space.sm }}>
                <View style={styles.itemHead}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={[type.heading, { color: c.text }]}>{sec?.label || it.section}</Text>
                    <Text style={[type.small, { color: c.muted }]}>
                      Section {sec?.old} (new Act s.{sec?.new}){oldOnly(it.section) && regimeShown === "new" ? " · counts only in the old regime" : ""}
                    </Text>
                  </View>
                  <Pill text={st.word} tone={st.tone} />
                </View>
                <Field label="Details" placeholder="Policy / receipt no., bank, month" value={it.item} editable={!locked && !verified} onChangeText={(t) => setItem(it.key, "item", t)} />
                <Field
                  label="Amount for the year (₹)"
                  keyboardType="number-pad"
                  inputMode="numeric"
                  value={it.declared}
                  editable={!locked && !verified}
                  onChangeText={(t) => setItem(it.key, "declared", digits(t))}
                  hint={sec?.note}
                />
                {verified ? <Text style={[type.small, { color: c.good }]}>HR verified {rupees(it.proof)}.</Text> : null}
                {it.status === "Rejected" && it.note ? <Text style={[type.small, { color: c.bad }]}>HR: {it.note}. Change it or add a new proof.</Text> : null}
                {it.proofName ? (
                  <Text style={[type.small, { color: c.muted }]}>
                    Proof: {it.proofName}
                  </Text>
                ) : null}
                {!locked && !verified && (
                  <View style={styles.itemActions}>
                    {it._id ? (
                      <Button
                        kind="secondary"
                        icon="cloud-upload-outline"
                        title={it.proofName ? "Change proof" : "Add proof"}
                        loading={uploading === it._id}
                        onPress={() => addProof(it)}
                        style={{ flex: 1 }}
                      />
                    ) : (
                      <Text style={[type.small, { color: c.muted, flex: 1 }]}>Save, then add the proof.</Text>
                    )}
                    <Button
                      kind="danger"
                      icon="trash-outline"
                      title="Remove"
                      onPress={() => {
                        setForm((f) => ({ ...f, items: f.items.filter((x) => x.key !== it.key) }));
                        setDirty(true);
                      }}
                    />
                  </View>
                )}
              </View>
            </Card>
          );
        })}

        {!locked &&
          (picking ? (
            <Card padded={false} title="WHAT IS IT FOR?">
              {v.sections.map((sec, i) => (
                <ListRow
                  key={sec.key}
                  label={sec.label}
                  note={`${sec.old} · ${sec.regime === "both" ? "both regimes" : "old regime only"}`}
                  onPress={() => {
                    tap();
                    setForm((f) => ({ ...f, items: [...f.items, { key: nextKey++, section: sec.key, item: "", declared: "", status: "Declared" }] }));
                    setDirty(true);
                    setPicking(false);
                  }}
                  last={i === v.sections.length - 1}
                />
              ))}
              <Button kind="quiet" title="Close" onPress={() => setPicking(false)} />
            </Card>
          ) : (
            <Button kind="secondary" icon="add" title="Add investment or rent" onPress={() => setPicking(true)} />
          ))}
      </Section>

      {error ? (
        <Card tone="bad">
          <Text style={[type.body, { color: c.bad }]}>{error}</Text>
        </Card>
      ) : null}
      <Text style={[type.small, { color: c.faint, textAlign: "center" }]}>
        Worked out by HR's payroll from your salary{v.salaryUpTo ? ` up to ${monthName(v.salaryUpTo)}` : ""}. Questions? Ask HR.
      </Text>
    </Screen>
  );
}

function RegimeBox({ label, amount, best, c }) {
  return (
    <View style={[styles.regime, { backgroundColor: c.card, borderColor: best ? c.good : c.border }]}>
      <Text style={[type.small, { color: c.muted }]}>{label}</Text>
      <Text style={[type.heading, type.figure, { color: best ? c.good : c.text }]}>{rupees(amount)}</Text>
      {best ? <Text style={[type.small, { color: c.good, fontWeight: "700" }]}>Lower tax</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  split: { borderRadius: radius.inner, padding: space.md, gap: space.xs, marginTop: space.sm },
  compare: { flexDirection: "row", gap: space.sm, marginTop: space.sm },
  regime: { flex: 1, borderRadius: radius.inner, borderWidth: 1.5, padding: space.md, gap: 2 },
  note: { flexDirection: "row", gap: space.sm, alignItems: "flex-start", paddingVertical: 4 },
  itemHead: { flexDirection: "row", alignItems: "flex-start", gap: space.sm },
  itemActions: { flexDirection: "row", alignItems: "center", gap: space.sm },
  noTax: { flexDirection: "row", gap: space.md, alignItems: "flex-start" }
});

import axios from "axios";
import { useEffect, useState } from "react";
import { AsyncSection } from "../common/AsyncSection";
import { Button } from "../common/Button";
import { Card } from "../common/Card";
import { EmptyState } from "../common/EmptyState";
import { Modal } from "../common/Modal";
import { SkeletonRows } from "../common/Skeleton";
import { Table } from "../common/Table";
import { useAsync } from "../../hooks/useAsync";
import { useConfirm } from "../../hooks/useConfirm";
import { apiErrorMessage } from "../../services/api";
import {
  UNAVAILABLE, approveSettlement, getCardIdentity, getExplanationOptions, getSettlementMatches, getSettlementSuggestions, previewSettlement, rejectSettlement, revokeSettlement,
} from "../../services/cardSettlement.service";
import { toast } from "../../services/toast";
import type { CardIdentityOverview, CardIdentityWarning, ExplanationOption, SettlementCycle, SettlementInput, SettlementLine, SettlementMatch, SettlementPreview } from "../../types/models";
import { cardDigits, formatCurrency, formatDate, formatMonthKey } from "../../utils/format";

const REASONS: Record<string, string> = {
  cycle_matched: "תפוס — מותאם לחיוב בנק אחר", cycle_settled_by_bank_row: "כבר מכוסה בחיוב בנק אחר", rejected_by_her: "דחית את ההתאמה הזו",
};
const STATUSES: Record<string, { label: string; tone: string }> = {
  approved: { label: "מאושרת", tone: "verified" }, stale: { label: "לא בתוקף — הנתונים השתנו", tone: "unknown" },
  revoked: { label: "בוטלה", tone: "reported" }, rejected: { label: "נדחתה", tone: "estimated" },
};
const PROBLEMS: Record<string, string> = {
  bank_row_missing: "תנועת הבנק נמחקה", bank_row_resolution: "משמעות תנועת הבנק השתנתה", bank_amount_changed: "סכום תנועת הבנק השתנה",
  expense_missing: "ההוצאה נמחקה", expense_amount_changed: "סכום ההוצאה השתנה", expense_not_excluded: "ההוצאה כבר אינה מוחרגת", foreign_exclusion: "הוחרגה הוצאה אחרת",
  card_missing: "הכרטיס נמחק", cycle_changed: "עסקאות סבב החיוב השתנו", explanation_row_missing: "שורת הסבר נמחקה", explanation_row_changed: "שורת הסבר השתנתה",
  keys_inconsistent: "ההתאמה אינה עקבית",
};
const KINDS: Record<string, string> = { physical_last4: "ספרות הכרטיס בדוח", bank_payment_ref: "מספר שמופיע בתנועת הבנק", statement_title: "כותרת הדוח", wallet_token: "אסימון ארנק דיגיטלי" };
const SOURCES: Record<string, string> = { file_title: "כותרת הקובץ", file_column: "עמודה בקובץ", bank_line: "תנועת בנק", user: "דיווח שלך" };
const ID_STATUS: Record<string, { label: string; tone: string }> = {
  suggested: { label: "הצעה — לא אומת", tone: "unknown" }, confirmed: { label: "אושר", tone: "verified" }, rejected: { label: "נדחה", tone: "estimated" },
};
const DIGITS_STATUS: Record<string, { label: string; tone: string }> = {
  unverified: { label: "ספרות לא אומתו", tone: "unknown" }, confirmed: { label: "ספרות אושרו", tone: "verified" }, unknown: { label: "ספרות לא ידועות", tone: "unknown" },
};
const COMPANIES: Record<string, string> = { cal: "כאל", max: "מקס", isracard: "ישראכרט", amex: "אמריקן אקספרס", diners: "דיינרס" };

const Badge = ({ tone, children }: { tone: string; children: string }) => <span className={`uncert-badge uncert-badge-${tone}`}>{children}</span>;
const monthLabel = (year: number, month: number) => formatMonthKey(`${year}-${String(month).padStart(2, "0")}`);
const near = (a: number, b: number) => Math.abs(a - b) < 0.005;
const gapText = (gap: number) => gap === 0 ? "באותו יום כמו החיוב בבנק" : gap > 0 ? `${gap} ימים לפני החיוב בבנק` : `${-gap} ימים אחרי החיוב בבנק`;
const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;
const statusOf = (e: unknown) => (axios.isAxiosError(e) ? e.response?.status : undefined);

function cardName(o: CardIdentityOverview, id: number) {
  const c = o.cards.find((x) => x.id === id);
  return c ? `${c.name} · ${cardDigits(c.lastFour)}` : `כרטיס ${id}`;
}
function warningText(o: CardIdentityOverview, w: CardIdentityWarning): string {
  switch (w.type) {
    case "duplicate_identifier": return `אותו מזהה (${KINDS[w.kind] ?? w.kind} ${w.value}) מופיע בכמה כרטיסים: ${w.cardIds.map((id) => cardName(o, id)).join(", ")}. ייתכן שזה כרטיס אחד וייתכן שאלה שניים — רק את יכולה לקבוע. שום דבר לא אוחד.`;
    case "duplicate_last_four": return `לכמה כרטיסים אותן ספרות ${w.value}: ${w.cardIds.map((id) => cardName(o, id)).join(", ")}. הכרטיסים נשארים נפרדים.`;
    case "last_four_differs": return `בדוח מופיעות הספרות ${w.value} (${KINDS[w.kind] ?? w.kind}), אבל בכרטיס ${cardName(o, w.cardId)} שמורות ${cardDigits(w.cardLastFour)}. לא תוקן אוטומטית.`;
    case "identifier_without_card": return `המזהה ${w.value} (${KINDS[w.kind] ?? w.kind}) לא משויך לאף כרטיס.`;
    case "card_digits_unknown": return `הספרות של ${cardName(o, w.cardId)} לא ידועות. הן לא ימולאו מקובץ בלי אישורך.`;
  }
}
function bankNames(l: { company: string | null; digits: string | null }) {
  if (!l.company && !l.digits) return "התנועה לא מציינת חברת אשראי או ספרות.";
  return `בתנועה מופיע: ${[l.company ? COMPANIES[l.company] ?? l.company : null, l.digits].filter(Boolean).join(" · ")} — מוצג בלבד, לא משמש לזיהוי הכרטיס.`;
}
function CycleHead({ c }: { c: SettlementCycle }) {
  return <span className="settle-cycle-head">{c.cardName} · {cardDigits(c.cardLastFour)} — חיוב {formatDate(c.chargeDate)} · <strong className="mono">{formatCurrency(c.total)}</strong> ({c.count} עסקאות) · {gapText(c.dayGap)}</span>;
}

interface Target { line: SettlementLine; cycle: SettlementCycle; difference: number }

/**
 * C4: a bank card debit counted as one lump expense may be the money a card cycle itemizes. Side by side, she sees
 * exact pairs, differences, occupied cycles and her earlier decisions; only her explicit approval of a fresh preview
 * stops the lump counting. Nothing is selected for her, and every approval can be revoked.
 */
export function CardSettlementPanel() {
  const domains = ["credit", "bank", "expenses"];
  const suggestions = useAsync(getSettlementSuggestions, [], "לא הצלחנו לטעון את חיובי הכרטיס בבנק", domains);
  const matches = useAsync(getSettlementMatches, [], "לא הצלחנו לטעון את ההתאמות", domains);
  const identity = useAsync(getCardIdentity, [], "לא הצלחנו לטעון את זיהוי הכרטיסים", ["credit"]);
  const confirm = useConfirm();
  const [target, setTarget] = useState<Target | null>(null);
  const [options, setOptions] = useState<ExplanationOption[] | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const [preview, setPreview] = useState<{ data: SettlementPreview; receivedAt: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!preview) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [preview]);

  const enabled = suggestions.data !== null && suggestions.data !== UNAVAILABLE && suggestions.data.enabled;
  const reloadAll = () => Promise.all([suggestions.reload(), matches.reload()]);
  const inputOf = (t: Target, ids: number[]): SettlementInput => ({ bankTransactionId: t.line.bankTransactionId, cardId: t.cycle.cardId, chargeDate: t.cycle.chargeDate, explanationIds: [...ids].sort((a, b) => a - b) });
  const remaining = preview ? Math.max(0, preview.data.expiresInSeconds * 1000 - (now - preview.receivedAt)) : 0;
  const expired = preview !== null && remaining === 0;
  const pickedSum = Math.round((options ?? []).filter((o) => picked.includes(o.id)).reduce((s, o) => s + o.amount, 0) * 100) / 100;
  const canDecide = preview !== null && !expired && enabled && preview.data.enabled && !busy;
  const approveHint = !preview ? (target && target.difference !== 0 ? "ההפרש עדיין לא מוסבר — אי אפשר לאשר." : "צריך תצוגה מקדימה תקפה.")
    : expired ? "התצוגה המקדימה פגה." : !enabled || !preview.data.enabled ? "ההתאמה כבויה." : !consent ? "צריך לסמן את האישור המפורש." : null;

  function close() {
    setTarget(null); setOptions(null); setPicked([]); setPreview(null); setProblem(null); setConsent(false);
  }
  async function runPreview(t: Target, ids: number[]) {
    setBusy(true); setProblem(null); setConsent(false); setPreview(null);
    try {
      const data = await previewSettlement(inputOf(t, ids));
      setPreview({ data, receivedAt: Date.now() }); setNow(Date.now());
    } catch (e) {
      setProblem(apiErrorMessage(e, "לא הצלחנו להכין תצוגה מקדימה. לא בוצע שינוי."));
    } finally { setBusy(false); }
  }
  function open(line: SettlementLine, cycle: SettlementCycle, difference: number) {
    const t = { line, cycle, difference };
    close(); setTarget(t);
    if (difference === 0) { void runPreview(t, []); return; }
    getExplanationOptions(cycle.cardId).then(setOptions).catch((e: unknown) => { setOptions([]); setProblem(apiErrorMessage(e, "לא הצלחנו לטעון שורות להסבר ההפרש")); });
  }
  function toggle(id: number) {
    // A changed selection is a different pairing: the earlier preview and its token no longer apply.
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id])); setPreview(null); setConsent(false); setProblem(null);
  }
  async function decide(kind: "approve" | "reject") {
    if (!target || !preview) return;
    setBusy(true);
    try {
      if (kind === "approve") await approveSettlement(inputOf(target, picked), preview.data.token);
      else await rejectSettlement(inputOf(target, picked), preview.data.token);
      toast.success(kind === "approve" ? "ההתאמה אושרה. החיוב בבנק לא נספר פעמיים — אפשר לבטל בכל עת." : "הדחייה נרשמה. ההתאמה לא תוצע שוב כל עוד הנתונים זהים.");
      close(); await reloadAll();
    } catch (e) {
      const status = statusOf(e);
      setPreview(null); setConsent(false);
      setProblem(status === 409 ? `${apiErrorMessage(e)} לא בוצע שינוי.` : apiErrorMessage(e, "הפעולה נכשלה. לא בוצע שינוי."));
      if (status === 403 || status === 409) void reloadAll();
    } finally { setBusy(false); }
  }
  function revoke(m: SettlementMatch) {
    confirm.ask({ title: "ביטול התאמה", confirmLabel: "לבטל את ההתאמה", message: `לבטל את ההתאמה? ההוצאה מהבנק (${formatCurrency(m.bankAmount)}) תיספר שוב, ותנועת הבנק תחזור למצבה הקודם. ההתאמה נשמרת בהיסטוריה.` },
      async () => { await revokeSettlement(m.id, m.version); toast.success("ההתאמה בוטלה. ההוצאה נספרת שוב."); await reloadAll(); });
  }

  return (
    <Card title="התאמת חיובי כרטיס בבנק לפירוט הכרטיס" className="settle-panel">
      {confirm.dialog}
      <p className="text-muted">חיוב כרטיס בבנק שנספר כהוצאה אחת יכול להיות אותו כסף שמפורט בסבב החיוב של הכרטיס. רק את מאשרת התאמה, ואז החיוב לא נספר פעמיים. כל השורות המקוריות נשמרות, ואפשר לבטל.</p>
      <AsyncSection resource={suggestions} errorTitle="לא הצלחנו לטעון את חיובי הכרטיס בבנק" skeleton={<SkeletonRows rows={4} />}>
        {(data) => data === UNAVAILABLE ? <EmptyState icon="🧾" title="התאמת חיובי אשראי עדיין לא זמינה" hint="המסד הזה עוד לא הוכן להתאמות. שום נתון לא השתנה." /> : (<>
          {!data.enabled && <p role="status" className="settle-notice">ההתאמה כבויה כרגע. אפשר לעיין, לצפות בתצוגה מקדימה ולבטל התאמה קיימת — לא לאשר ולא לדחות.</p>}
          {data.months.length > 0 && <div className="incoming-totals" role="group" aria-label="סך ההוצאות בחודשי החיובים">
            {data.months.map((m) => <div key={`${m.year}-${m.month}`} role="group" aria-label={`הוצאות ${monthLabel(m.year, m.month)}: ${formatCurrency(m.expenseTotal)}`}>
              <span className="text-muted">הוצאות {monthLabel(m.year, m.month)}</span> <strong className="mono">{formatCurrency(m.expenseTotal)}</strong></div>)}
          </div>}
          {data.lines.length === 0 ? <p className="text-muted">אין חיובי כרטיס בבנק שנספרים כהוצאה ללא פירוט.</p> : <div className="settle-lines">
            {data.lines.map((l) => {
              const none = !l.candidates.length && !l.differing.length && !l.unavailable.length;
              const head = `settle-line-${l.bankTransactionId}`;
              return (
                <section key={l.bankTransactionId} className="settle-line" aria-labelledby={head}>
                  <div className="settle-pair">
                    <div className="settle-side">
                      <h4 id={head}>חיוב בבנק · {formatDate(l.date)} · {formatCurrency(l.amount)}</h4>
                      <p dir="auto">{l.description}</p>
                      <p className="text-muted">{bankNames(l.bankCard)}</p>
                      <Badge tone="unknown">נספר כעת כהוצאה ללא פירוט</Badge>
                    </div>
                    <div className="settle-side">
                      <h4>סבבי חיוב בכרטיס, עד 5 ימים מהחיוב</h4>
                      {none ? <p className="text-muted">אין סבב חיוב קרוב של כרטיס מתאים. החיוב נשאר הוצאה.</p> : <ul className="settle-cycles">
                        {l.candidates.map((c) => <li key={`c${c.cardId}${c.chargeDate}`} className="settle-cycle">
                          <CycleHead c={c} /><Badge tone="verified">סכום זהה</Badge>
                          {c.contested && <Badge tone="unknown">מוצע גם לחיוב בנק אחר — רק אחד יכול להתאים</Badge>}
                          <Button size="sm" onClick={() => open(l, c, 0)} aria-label={`תצוגה מקדימה: ${formatCurrency(l.amount)} מ־${formatDate(l.date)} מול ${c.cardName} ${formatDate(c.chargeDate)}`}>תצוגה מקדימה</Button>
                        </li>)}
                        {l.differing.map((c) => <li key={`d${c.cardId}${c.chargeDate}`} className="settle-cycle">
                          <CycleHead c={c} /><Badge tone="unknown">{`הפרש לא מוסבר: ${formatCurrency(Math.abs(c.difference))}`}</Badge>
                          <Button size="sm" variant="outline" onClick={() => open(l, c, c.difference)} aria-label={`הסבר ההפרש: ${formatCurrency(l.amount)} מ־${formatDate(l.date)} מול ${c.cardName} ${formatDate(c.chargeDate)}`}>בחירת שורות להסבר</Button>
                        </li>)}
                        {l.unavailable.map((c) => <li key={`u${c.cardId}${c.chargeDate}`} className="settle-cycle">
                          <CycleHead c={c} /><Badge tone="estimated">{REASONS[c.reason] ?? c.reason}</Badge>
                        </li>)}
                      </ul>}
                    </div>
                  </div>
                </section>
              );
            })}
          </div>}
        </>)}
      </AsyncSection>

      <h3>התאמות והחלטות קודמות</h3>
      <AsyncSection resource={matches} errorTitle="לא הצלחנו לטעון את ההתאמות" skeleton={<SkeletonRows rows={3} />}>
        {(list) => list === UNAVAILABLE || !list.length ? <p className="text-muted">עוד אין התאמות.</p> : <Table rowKey={(m) => m.id} rows={list} pageSize={10} columns={[
          { key: "s", header: "מצב", render: (m) => {
            const s = STATUSES[m.status] ?? { label: m.status, tone: "reported" };
            const problems = [...(m.history ?? [])].reverse().find((h) => h.problems?.length)?.problems ?? [];
            return <><Badge tone={s.tone}>{s.label}</Badge>{m.status === "stale" && problems.length > 0 && <span className="text-muted"> · {problems.map((p) => PROBLEMS[p] ?? p).join(", ")}</span>}</>;
          } },
          { key: "b", header: "חיוב בבנק", render: (m) => m.bankTransaction ? <><span>{formatDate(m.bankTransaction.date)}</span> <span dir="auto">{m.bankTransaction.description}</span></> : "התנועה נמחקה" },
          { key: "c", header: "כרטיס וסבב", render: (m) => <>{m.card ? `${m.card.name} · ${cardDigits(m.card.lastFour)}` : "הכרטיס נמחק"} — {formatDate(m.chargeDate)}</> },
          { key: "a", header: "סכום", align: "left", render: (m) => <span className="mono">{formatCurrency(m.bankAmount)}</span> },
          { key: "d", header: "הפרש", align: "left", render: (m) => near(m.difference, 0) ? "אין" : <><span className="mono">{formatCurrency(m.difference)}</span> <span className="text-muted">(הוסבר ב־{m.explanations.length} שורות)</span></> },
          { key: "x", header: "", render: (m) => m.status === "approved" ? <Button size="sm" variant="ghost" onClick={() => revoke(m)} aria-label={`ביטול ההתאמה של ${formatCurrency(m.bankAmount)} מ־${m.bankTransaction ? formatDate(m.bankTransaction.date) : ""}`}>ביטול התאמה</Button> : null },
        ]} />}
      </AsyncSection>

      <h3>זיהוי הכרטיסים — מקורות ואימות</h3>
      <AsyncSection resource={identity} errorTitle="לא הצלחנו לטעון את זיהוי הכרטיסים" skeleton={<SkeletonRows rows={2} />}>
        {(o) => !o.available ? <p className="text-muted">זיהוי הכרטיסים עדיין לא זמין במסד הזה.</p> : (<>
          {o.warnings.length > 0 && <ul className="settle-warnings" aria-label="אזהרות זיהוי כרטיסים">{o.warnings.map((w, i) => <li key={i}>{warningText(o, w)}</li>)}</ul>}
          <ul className="settle-cycles">
            {o.cards.map((c) => {
              const ids = o.identifiers.filter((x) => x.cardId === c.id);
              const digits = DIGITS_STATUS[c.lastFourStatus] ?? DIGITS_STATUS.unknown!;
              return <li key={c.id} className="settle-cycle">
                <span className="settle-cycle-head"><strong>{c.name}</strong> · {cardDigits(c.lastFour)} <Badge tone={digits.tone}>{c.lastFour === null ? "ספרות לא ידועות" : digits.label}</Badge></span>
                {ids.length === 0 ? <span className="text-muted">אין מזהים מקבצים.</span> : ids.map((x) => <span key={x.id} className="settle-identifier">
                  {KINDS[x.kind] ?? x.kind}: <bdi className="mono">{x.value}</bdi> · {SOURCES[x.source] ?? x.source} <Badge tone={ID_STATUS[x.status]?.tone ?? "reported"}>{ID_STATUS[x.status]?.label ?? x.status}</Badge>
                </span>)}
              </li>;
            })}
          </ul>
        </>)}
      </AsyncSection>

      <Modal title="התאמת חיוב בבנק לסבב חיוב" open={!!target} onClose={close} size="wide"
        footer={<>
          <Button variant="ghost" onClick={close}>סגירה</Button>
          <Button variant="outline" disabled={!canDecide} onClick={() => void decide("reject")}>זו לא אותה התאמה — דחייה</Button>
          <Button disabled={!canDecide || !consent} onClick={() => void decide("approve")}>אישור ההתאמה</Button>
        </>}>
        {target && (<>
          <div className="settle-pair">
            <div className="settle-side"><h4>חיוב בבנק</h4><p>{formatDate(target.line.date)} · <strong className="mono">{formatCurrency(target.line.amount)}</strong></p><p dir="auto">{target.line.description}</p></div>
            <div className="settle-side"><h4>סבב החיוב</h4><p><CycleHead c={target.cycle} /></p></div>
          </div>
          {target.difference !== 0 && <fieldset className="settle-explain">
            <legend>הסבר ההפרש של {formatCurrency(Math.abs(target.difference))}</legend>
            <p className="text-muted">רק שורות של הכרטיס בלי מועד חיוב — למשל תשלום שמועד החיוב שלו חסר — יכולות להסביר הפרש. שום שורה לא נבחרת בשבילך.</p>
            {options === null ? <SkeletonRows rows={2} /> : options.length === 0 ? <p>אין שורות שיכולות להסביר את ההפרש. ההפרש נשאר לא מוסבר, ולכן אי אפשר לאשר.</p>
              : options.map((o) => <label key={o.id} className="household-consent"><input type="checkbox" checked={picked.includes(o.id)} onChange={() => toggle(o.id)} />
                <span>{o.businessName} · {formatDate(o.date)} · <span className="mono">{formatCurrency(o.amount)}</span>{o.installmentNumber ? ` · תשלום ${o.installmentNumber} מתוך ${o.paymentCount}` : ""} · בלי מועד חיוב</span></label>)}
            <p role="status">נבחרו {formatCurrency(pickedSum)} מתוך הפרש של {formatCurrency(target.difference)} — {near(pickedSum, target.difference) ? "ההפרש מוסבר עד האגורה" : "ההפרש עדיין לא מוסבר"}</p>
            <Button variant="outline" disabled={busy || !picked.length} onClick={() => void runPreview(target, picked)}>תצוגה מקדימה</Button>
          </fieldset>}
          {problem && <div role="alert" className="settle-problem"><p>{problem}</p>
            {(target.difference === 0 || picked.length > 0) && <Button size="sm" variant="outline" disabled={busy} onClick={() => void runPreview(target, picked)}>תצוגה מקדימה חדשה</Button>}</div>}
          {busy && !preview && <SkeletonRows rows={2} />}
          {preview && <section className="settle-preview" aria-label="תצוגה מקדימה">
            <h4>מה יקרה אם תאשרי</h4>
            <ul>
              <li>ההוצאה מספר {preview.data.expenseToExclude.id} ({formatCurrency(preview.data.expenseToExclude.amount)}) תפסיק להיספר. היא נשמרת, ואפשר לבטל.</li>
              <li>תנועת הבנק ועסקאות הכרטיס נשארות כמו שהן — אותם מזהים, אותן קטגוריות, ותוכניות התקציב לא משתנות.</li>
              {preview.data.explanations.length > 0 && <li>ההפרש של {formatCurrency(preview.data.difference)} מוסבר ב: {preview.data.explanations.map((x) => `${x.businessName} (${formatCurrency(x.amount)})`).join(", ")}.</li>}
            </ul>
            <dl className="incoming-totals" aria-label="השפעה על החודש">
              <div><dt className="text-muted">הוצאות {monthLabel(preview.data.impact.year, preview.data.impact.month)} עכשיו</dt><dd className="mono">{formatCurrency(preview.data.impact.expenseTotalNow)}</dd></div>
              <div><dt className="text-muted">אחרי האישור</dt><dd className="mono">{formatCurrency(preview.data.impact.expenseTotalAfter)}</dd></div>
            </dl>
            {expired ? <p role="alert" className="settle-problem">התצוגה המקדימה פגה. יש לפתוח תצוגה מקדימה חדשה.
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void runPreview(target, picked)}>תצוגה מקדימה חדשה</Button></p>
              : <p className="text-muted">התצוגה המקדימה בתוקף עוד {clock(remaining)}.</p>}
            <label className="household-consent"><input type="checkbox" checked={consent} disabled={expired || !enabled || !preview.data.enabled} onChange={(e) => setConsent(e.target.checked)} />
              אני מאשרת שהחיוב בבנק הוא אותו כסף כמו סבב החיוב הזה, ושההוצאה שלו לא תיספר שוב.</label>
          </section>}
          {(!enabled || (preview && !preview.data.enabled)) && <p role="status" className="settle-notice">ההתאמה כבויה — אפשר לצפות בתצוגה המקדימה, לא לאשר ולא לדחות.</p>}
          {approveHint && <p className="text-muted" id="settle-approve-hint">{approveHint}</p>}
        </>)}
      </Modal>
    </Card>
  );
}

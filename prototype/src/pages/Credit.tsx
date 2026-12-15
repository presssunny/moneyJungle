import { useNavigate, useSearchParams } from "react-router-dom";
import { Icon } from "../components/Icon";
import { EmptyState, Notice, ReadOnlyNote, Section } from "../components/feedback";
import { Button, Card, CertaintyChip, Money, Tag, Unknown } from "../components/ui";
import { useData } from "../data";
import type { CardInfo, Statement } from "../data/types";
import { useApp } from "../state/AppState";
import { useDialogs } from "../state/dialogs";
import { DataTable } from "../templates/DataTable";
import { InsideButton } from "../components/InsideButton";
import { SettlementPanel } from "./SettlementPanel";

function CardArt({ c, selected, onPick }: { c: CardInfo; selected: boolean; onPick: () => void }) {
  return (
    <button type="button" className={`pj-cardart pj-cardart-${c.art} ${selected ? "pj-cardart-on" : ""}`} aria-pressed={selected} onClick={onPick}>
      <span className="pj-cardart-top"><strong>{c.issuer}</strong><Icon name="card" size={22} /></span>
      <span className="pj-cardart-num"><bdi className="pj-num">•••• {c.last4}</bdi></span>
      <span className="pj-cardart-bot"><span>מועד חיוב</span>{c.chargeDate ? <bdi className="pj-num">{c.chargeDate}</bdi> : <Unknown compact />}</span>
    </button>
  );
}

export function CreditTab() {
  const d = useData();
  const { readOnly } = useApp();
  const { open } = useDialogs();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const card = d.cards.find((c) => c.id === params.get("card")) ?? d.cards[0];
  const fromCard = { from: { label: "כרטיסי אשראי", path: `/accounts?tab=credit&card=${card?.id ?? ""}` } };

  if (d.cards.length === 0 || !card) {
    return <EmptyState title="עוד לא נוספו כרטיסי אשראי" text="אפשר להוסיף כרטיס, או להעלות דוח אשראי והכרטיס יזוהה ממנו." action={!readOnly ? <Button variant="primary" icon="plus" onClick={() => open("cardForm", { cardId: null })}>הוספת כרטיס</Button> : <Button icon="upload" onClick={() => navigate("/imports")}>העלאת דוח</Button>} />;
  }
  const gap = card.statements.find((s) => s.source === null);
  const txns = d.txns.filter((t) => t.account.includes(card.last4));
  return (
    <div className="pj-stack">
      <ReadOnlyNote />
      <div className="pj-wallet" role="group" aria-label="הכרטיסים שלי">
        {d.cards.map((c) => <CardArt key={c.id} c={c} selected={c.id === card.id} onPick={() => setParams({ tab: "credit", card: c.id })} />)}
        {!readOnly && <button type="button" className="pj-cardadd" onClick={() => open("cardForm", { cardId: null })}><Icon name="plus" size={22} />הוספת כרטיס</button>}
      </div>
      <Card title={`${card.issuer} ${card.last4}`} tone="hero" actions={!readOnly ? <Button size="sm" icon="edit" onClick={() => open("cardForm", { cardId: card.id })}>עריכת כרטיס</Button> : undefined}>
        <Section id="card-next" title="החיוב הקרוב" minHeight={110}>
          <div className="pj-split">
            <div>
              <span className="pj-kpi-label">החיוב הקרוב</span>
              <Money v={card.nextAmount} size="hero" marker={card.nextAmount !== null && card.nextAmountKind === "estimated" ? "estimated" : undefined} />
              {card.nextAmountKind === "partial" && card.nextAmount !== null && <CertaintyChip kind="partial" size="sm" />}
            </div>
            <div className="pj-datechips">
              <span className="pj-datechip"><span>מועד חיוב</span>{card.chargeDate ? <bdi className="pj-num">{card.chargeDate}</bdi> : <Unknown compact />}</span>
              <span className="pj-datechip"><span>תאריך קנייה אחרון בחיוב</span>{card.purchasesThrough === "לא ידוע" ? <Unknown compact /> : <bdi className="pj-num">{card.purchasesThrough}</bdi>}</span>
            </div>
          </div>
          <InsideButton metric="nextDebit" title={`${card.issuer} ${card.last4}`} />
          <p className="pj-sub">{card.billingNote}</p>
          <Notice tone="info" title="חודש הקנייה וחודש החיוב יכולים להיות שונים">הוצאות נספרות לפי תאריך הקנייה. מועד החיוב משמש רק לתזרים וליומן.</Notice>
        </Section>
      </Card>
      <Card title="דוחות הכרטיס">
        <Section id="card-statements" title="דוחות הכרטיס" minHeight={160}>
          <DataTable<Statement> caption="דוחות הכרטיס" rows={card.statements} rowKey={(s) => s.id}
            columns={[
              { key: "p", header: "תקופה", render: (s) => s.period },
              { key: "a", header: "סכום", num: true, render: (s) => <Money v={s.amount} exact /> },
              { key: "src", header: "מקור", render: (s) => s.source === null ? <Tag>אין מקור</Tag> : <button type="button" className="pj-linkbtn" onClick={() => navigate(`/data?source=${s.id}`, { state: { from: { label: "כרטיס אשראי", path: `/accounts?tab=credit&card=${card.id}` } } })}>{s.source === "file" ? "קובץ" : "חיבור"}: <span dir="auto">{s.sourceName}</span></button> },
              { key: "st", header: "מצב", render: (s) => s.status === "pending" ? <CertaintyChip kind="partial" label="ממתין לאישור" size="sm" /> : s.status === "approved" ? <CertaintyChip kind="verified" label="מאושר" size="sm" /> : <CertaintyChip kind="unknown" size="sm" /> },
              { key: "l", header: "איפה נרשם", render: (s) => <span className="pj-sub">{s.landed}</span>, wide: true },
            ]}
            card={(s) => ({ title: s.period, meta: <>{s.source === null ? "אין מקור" : s.source === "file" ? "קובץ" : "חיבור"} · {s.status === "pending" ? "ממתין לאישור" : s.status === "approved" ? "מאושר" : "לא ידוע"}</>, amount: <Money v={s.amount} exact /> })} />
          {gap && (
            <Notice tone="missing" title="אין פירוט כרטיס לחיוב הזה" action={!readOnly ? <Button size="sm" variant="primary" icon="upload" onClick={() => navigate(`/imports?card=${card.id}`, { state: fromCard })}>ייבוא דוח</Button> : undefined}>
              החיוב {gap.period} מופיע בבנק, אבל עוד לא הועלה הדוח שמפרט אותו.
            </Notice>
          )}
        </Section>
      </Card>
      <SettlementPanel />
      <Card title="תנועות החודש בכרטיס">
        <Section id="card-txns" title="תנועות הכרטיס">
          {txns.length === 0 ? <p className="pj-sub">אין תנועות בכרטיס בחודש שנבחר.</p> : <ul className="pj-plainlist">{txns.map((t) => <li key={t.id}><span dir="auto">{t.desc}<small className="pj-sub"> <bdi className="pj-num">{t.date}</bdi></small></span><Money v={t.amount} dir={t.direction} exact /></li>)}</ul>}
        </Section>
      </Card>
    </div>
  );
}

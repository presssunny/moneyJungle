import { Link } from "react-router-dom";
import { LoanPaymentTable } from "../components/MoneyPicture";
import { ActionMenu } from "../components/ActionMenu";
import { EmptyState, Notice, ReadOnlyNote, Section } from "../components/feedback";
import { Button, Card, Money, Tag } from "../components/ui";
import { useData } from "../data";
import { useApp } from "../state/AppState";
import { useAct } from "../state/actions";
import { useDialogs } from "../state/dialogs";
import * as mock from "../state/mockServer";

export function LoansTab() {
  const d = useData();
  const ms = mock.useMock();
  const { readOnly, scenario } = useApp();
  const { open, toast } = useDialogs();
  const act = useAct();
  const unsplit = ms.marks["fixture:loansplit"] === "unknown";
  const openLoans = d.loans.filter((l) => !l.closed);
  const closed = d.loans.filter((l) => l.closed);
  if (d.loans.length === 0) return <EmptyState title="אין הלוואות" text="הלוואות מזוהות מדפי החשבון, או שאפשר להוסיף אותן ידנית." />;
  return (
    <div className="pj-stack">
      <ReadOnlyNote />
      <div className="pj-row-gap pj-end">
        <ActionMenu label="ייצוא הלוואות" actions={[{ label: "ייצוא ל־CSV", icon: "download", onClick: () => toast("הקובץ הורד (הדגמה בלבד).", { tone: "info" }) }, { label: "ייצוא ל־PDF", icon: "download", onClick: () => toast("הקובץ הורד (הדגמה בלבד).", { tone: "info" }) }]} />
      </div>
      <Section id="loans-open" title="הלוואות פתוחות" minHeight={180}>
        <div className="pj-catgrid">
          {openLoans.map((l) => (
            <Card key={l.id} title={l.name} actions={<Tag>{l.rate} ריבית</Tag>}>
              <p className="pj-sub">{l.lender}</p>
              <div className="pj-detail-grid">
                <div><span className="pj-kpi-label">יתרה לסילוק</span><Money v={l.remaining} size="kpi" /></div>
                <div><span className="pj-kpi-label">תשלום חודשי</span><Money v={l.monthly} size="kpi" /></div>
              </div>
              <div className="pj-row-gap">
                <Button size="sm" onClick={() => open("loanSchedule", { loanId: l.id })}>לוח סילוקין</Button>
                {ms.loanOffers.some((o) => o.loanId === l.id) && <Button size="sm" variant="outline" onClick={() => open("quote", { loanId: l.id })}>הצעת הבנק</Button>}
                {!readOnly && <Button size="sm" onClick={() => open("earlyRepayment", { loan: l.name, loanId: l.id })}>פירעון מוקדם</Button>}
                {!readOnly && <Button size="sm" variant="ghost" onClick={() => open("closeLoan", { loan: l.name, loanId: l.id })}>סגירת הלוואה</Button>}
              </div>
            </Card>
          ))}
          {openLoans.length === 0 && <p className="pj-sub">אין הלוואות פתוחות.</p>}
        </div>
      </Section>
      <div className="pj-split">
        <Card title="ריבית שנצברה (הוצאה מימונית)">
          <Section id="loans-interest" title="כרטיס הריבית">
            <Money v={scenario === "unknown" ? null : 1640} size="kpi" />
            <p className="pj-sub">הריבית נספרת בנפרד מההוצאות השוטפות. הקרן היא החזר חוב ולא הוצאה.</p>
          </Section>
        </Card>
        <Card title="התאמת תשלומים">
          <Section id="loans-recon" title="התאמת התשלומים">
            <LoanPaymentTable scope="loans" />
            <p className="pj-sub" data-testid="loans-recon-note">קרן היא החזר חוב: לא הוצאה, אבל כן יציאה מהחשבון ולכן היא בתזרים. ריבית נספרת פעם אחת, כהוצאה מימונית.</p>
            {unsplit && <Notice tone="partial" title="תשלום אחד לא פוצל לקרן וריבית">הוא מוצג בלי פיצול, ובלי פיצול שהומצא. התשלום המלא כלול בתזרים והוא ממתין לבדיקה.</Notice>}
            <div className="pj-row-gap">
              <Link className="pj-btn pj-btn-outline pj-btn-sm" to="/review">לפריטים לבדיקה</Link>
              {!readOnly && <Button size="sm" variant="ghost" aria-pressed={unsplit} data-testid="fixture-loansplit" onClick={() => act(mock.setMark("fixture:loansplit", unsplit ? "known" : "unknown", "המצב כבר נבחר."), unsplit ? "נתוני הבדיקה: כל הפיצולים ידועים." : "נתוני הבדיקה: נוסף תשלום בפיצול לא ידוע.")}>{unsplit ? "הסרת תשלום בפיצול לא ידוע (נתוני בדיקה)" : "הוספת תשלום בפיצול לא ידוע (נתוני בדיקה)"}</Button>}
            </div>
          </Section>
        </Card>
      </div>
      {closed.length > 0 && (
        <Card title="הלוואות סגורות">
          <ul className="pj-plainlist">{closed.map((l) => <li key={l.id}><span>{l.name} <small className="pj-sub">{l.lender}</small></span><Tag>נסגרה ב־03.2026</Tag></li>)}</ul>
        </Card>
      )}
    </div>
  );
}

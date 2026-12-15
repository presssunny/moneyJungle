import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { PageHeader } from "../chrome/PageParts";
import { ErrorMessage, Notice } from "../components/feedback";
import { Icon } from "../components/Icon";
import { Button, Card } from "../components/ui";
import { useApp } from "../state/AppState";
import { Wizard } from "../templates/Wizard";

const POINTS = [
  { icon: "bank", title: "כל הכסף במקום אחד", text: "דפי עו״ש, כרטיסי אשראי והלוואות, מהקבצים שכבר מורידים מהבנק" },
  { icon: "target", title: "תשובה ברורה", text: "כמה נכנס, כמה יצא ומה אפשר להוציא היום" },
  { icon: "lock", title: "בלי להקליד פרטי בנק", text: "חיבור נפתח רק בחלון הרשמי של הספק" },
];

export function LoginPage() {
  const { scenario, setLoggedIn } = useApp();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [state, setState] = useState<"idle" | "loading" | "wrong" | "network">("idle");

  function submit(e: FormEvent): void {
    e.preventDefault();
    setState("loading");
    window.setTimeout(() => {
      if (scenario === "error") setState("network");
      else if (password === "wrong") setState("wrong");
      else { setLoggedIn(true); navigate("/"); }
    }, 500);
  }
  return (
    <main className="pj-gate">
      <div className="pj-gate-shell">
        <section className="pj-gate-brand" aria-label="MoneyJungle">
          <div className="pj-gate-head"><span className="pj-logo-mark"><Icon name="leaf" size={28} /></span><span className="pj-gate-logo">MoneyJungle 2.0</span></div>
          <p className="pj-gate-tag">התמונה המלאה של הכסף המשפחתי.</p>
          <ul className="pj-gate-points">{POINTS.map((p) => <li key={p.title}><Icon name={p.icon} size={22} /><div><strong>{p.title}</strong><span>{p.text}</span></div></li>)}</ul>
        </section>
        <section className="pj-gate-panel">
          <h1 className="pj-h1">כניסה לחשבון</h1>
          <p className="pj-sub">עם האימייל והסיסמה שלך.</p>
          <form className="pj-form" onSubmit={submit} noValidate>
            <label className="pj-field"><span>אימייל</span><input type="email" dir="ltr" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
            <label className="pj-field"><span>סיסמה</span><input type="password" dir="ltr" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
            {state === "wrong" && <ErrorMessage title="האימייל או הסיסמה לא נכונים" text="בדקי את הפרטים ונסי שוב. אחרי כמה ניסיונות נכשלים הכניסה נחסמת לכמה דקות." />}
            {state === "network" && <ErrorMessage title="לא הצלחנו להתחבר לשרת" onRetry={() => setState("idle")} />}
            <Button type="submit" variant="primary" disabled={state === "loading"}>{state === "loading" ? "בודקת..." : "כניסה"}</Button>
          </form>
          <p className="pj-sub">באב־טיפוס כל סיסמה מתקבלת. הסיסמה "wrong" מדגימה שגיאת כניסה, ותרחיש "שגיאה" מדגים תקלת רשת.</p>
        </section>
      </div>
    </main>
  );
}

export function OnboardingPage() {
  const { scenario } = useApp();
  const navigate = useNavigate();
  const [uploaded, setUploaded] = useState(false);
  const state = scenario === "complete" || scenario === "viewer" ? "complete" : scenario === "partial" ? "partial" : "empty";
  return (
    <div className="pj-page">
      <PageHeader title="ברוכה הבאה" subtitle="כמה צעדים קטנים עד שרואים תמונה מלאה" />
      <Card>
        <Wizard id="onboarding" exitText="אפשר להמשיך להתקנה אחר כך מהבית." onExit={() => navigate("/")} finishLabel="להמשיך לבית עם המידע הקיים" onFinish={() => navigate("/")}
          steps={[
            { id: "hi", label: "היכרות", content: <p>כאן אוספים את הכסף של הבית: דפי בנק, כרטיסי אשראי והלוואות. כל מה שמעלים נבדק ומאושר לפני שהוא נספר.</p> },
            { id: "up", label: "העלאה ראשונה", skippable: true, content: (
              <div className="pj-dropzone"><Icon name="upload" size={30} /><strong>{uploaded ? "ויזה-4821-נובמבר.pdf" : "עוד לא הועלה קובץ"}</strong>
                <Button onClick={() => setUploaded(true)}>שימוש בקובץ לדוגמה</Button><Link to="/imports" className="pj-linkbtn">למסך ההעלאה המלא</Link></div>) },
            { id: "found", label: "מה זוהה", content: state === "empty" && !uploaded
              ? <Notice tone="missing" title="עוד אין נתונים">אפשר לדלג ולהמשיך. הסכומים יוצגו כ"לא ידוע" עד שיועלו דוחות.</Notice>
              : state === "partial" || (state === "empty" && uploaded) ? <Notice tone="partial" title="זוהה מידע חלקי">יש דוח כרטיס אחד. חסר דף חשבון בנק, ולכן "נשאר" יסומן כחלקי.</Notice>
              : <Notice tone="info" title="זוהו כל המקורות">דף חשבון אחד ושני דוחות אשראי נקלטו.</Notice> },
          ]} />
      </Card>
    </div>
  );
}

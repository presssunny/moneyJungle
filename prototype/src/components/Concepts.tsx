import { Icon } from "./Icon";

export type ConceptId = "income_minus_expense" | "cash_flow" | "bank_balance" | "gross_unused" | "overspend" | "net_remaining";

/** The only place these six names and explanations are written; every screen reads the name from here. */
export const CONCEPTS: Record<ConceptId, { name: string; short: string; long: string }> = {
  income_minus_expense: {
    name: "הכנסות פחות הוצאות",
    short: "הכנסות החודש פחות הוצאות החודש. החזר קרן של הלוואה או משכנתא אינו הוצאה.",
    long: "זה המספר החשבונאי: לפי תאריך הקנייה או הקבלה. ריבית נספרת פעם אחת, כהוצאה מימונית. הוא לא אומר כמה כסף יצא בפועל מהחשבון.",
  },
  cash_flow: {
    name: "תזרים בפועל",
    short: "הכנסות פחות כל מה שיצא בפועל מהחשבון, כולל החזר קרן של הלוואות.",
    long: "ההפרש מהמספר הקודם הוא בדיוק החזר הקרן, וגם תשלומי הלוואה שהפיצול שלהם לא ידוע. תזמון חיובי כרטיס ותנועות עתידיות לא נכללים בדוגמה הזו.",
  },
  bank_balance: {
    name: "יתרת הבנק בפועל",
    short: "הסכום שדווח בחשבונות הבנק, נכון לתאריך העוגן של כל חשבון.",
    long: "היתרה לא מחושבת משני המספרים הקודמים: היא כוללת כסף מחודשים קודמים וגם תנועות שעוד לא נרשמו.",
  },
  gross_unused: {
    name: "נותר בתקציב",
    short: "סכום המרווח בקטגוריות עם יעד שלא חרגו. זה ברוטו: לפני קיזוז חריגות.",
    long: "קטגוריה בלי יעד לא נכנסת לכאן. קטגוריה שחרגה תורמת אפס למרווח, והחריגה שלה מופיעה בנפרד.",
  },
  overspend: {
    name: "חריגה מצטברת",
    short: "סכום החריגות בקטגוריות עם יעד. חריגה אחת לא מתקזזת מול מרווח בקטגוריה אחרת.",
    long: "כל חריגה נספרת במלואה, עד האגורה. בכיסוי חלקי מוצגת החריגה לפי מה שנרשם.",
  },
  net_remaining: {
    name: "נותר נטו",
    short: "נותר בתקציב פחות חריגה מצטברת. הערך מחושב בשרת ויכול להיות שלילי.",
    long: "זה מספר שלישי, נפרד מהשניים שהוא נגזר מהם. הוא לא מחליף אותם ולא נכנס לסכומי ההוצאה.",
  },
};

const ORDER: ConceptId[] = ["income_minus_expense", "cash_flow", "bank_balance", "gross_unused", "overspend", "net_remaining"];

export function ConceptsStrip() {
  return (
    <details className="pj-disclosure pj-concepts" data-testid="concepts-strip">
      <summary><Icon name="info" size={18} /><span>מה כל מספר אומר: שישה מושגים נפרדים</span></summary>
      <ul className="pj-plainlist pj-concepts-list">
        {ORDER.map((id) => (
          <li key={id} data-concept={id} data-testid={`concept-${id}`} title={CONCEPTS[id].long}>
            <strong>{CONCEPTS[id].name}</strong>
            <span className="pj-sub">{CONCEPTS[id].short}</span>
            <details className="pj-concept-more">
              <summary>הסבר מלא</summary>
              <p className="pj-sub">{CONCEPTS[id].long}</p>
            </details>
          </li>
        ))}
      </ul>
    </details>
  );
}

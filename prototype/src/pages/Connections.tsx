import { EmptyState, Notice, ReadOnlyNote, Section } from "../components/feedback";
import { Button, Card, CertaintyChip, Tag } from "../components/ui";
import { useData } from "../data";
import { useApp } from "../state/AppState";
import { useDialogs } from "../state/dialogs";
import * as mock from "../state/mockServer";
import { EntityList } from "../templates/EntityList";
import { Icon } from "../components/Icon";

const PROVIDERS: { id: string; name: string; supported: boolean }[] = [
  { id: "p1", name: "בנק הדוגמה", supported: true },
  { id: "p2", name: "אשראי הדוגמה", supported: true },
  { id: "p3", name: "בנק המזרח (לדוגמה)", supported: false },
  { id: "p4", name: "חברת ביטוח לדוגמה", supported: false },
];

export function ConnectionsTab() {
  const removed = mock.useMock().marks["conn:c1"] === "removed";
  const d = useData();
  const { open, toast } = useDialogs();
  const { readOnly } = useApp();
  return (
    <div className="pj-stack">
      <ReadOnlyNote />
      <Notice tone="info" icon="shield" title="חיבור רק דרך החלון הרשמי של הספק">אצלנו לא מקלידים פרטי כניסה. הסנכרון רץ רק בלחיצה שלך, ואם נדרש אימות נוסף הוא נעצר בלי ניסיון חוזר.</Notice>
      <Card title="ספקים">
        <div className="pj-tiles" role="list" aria-label="ספקים">
          {PROVIDERS.map((p) => (
            <div key={p.id} role="listitem" className="pj-tile pj-tile-static">
              <Icon name="plug" size={24} /><strong>{p.name}</strong>
              {p.supported ? (!readOnly ? <Button size="sm" variant="primary" onClick={() => open("connect", { provider: p.name })}>חיבור</Button> : <span className="pj-sub">צפייה בלבד</span>) : <Tag>עוד לא זמין</Tag>}
            </div>
          ))}
        </div>
      </Card>
      <Card title="חיבורים קיימים">
        <Section id="conn-list" title="החיבורים הקיימים" minHeight={120}>
          {!d.summary.hasData || removed ? <EmptyState title="אין חיבורים" text="כשתחברי ספק, הוא יופיע כאן עם מועד הסנכרון האחרון." /> : (
            <EntityList label="חיבורים קיימים" items={[{ id: "c1", title: <>בנק הדוגמה <CertaintyChip kind="verified" label="מחובר" size="sm" /></>, meta: "סנכרון אחרון: 15.12.2026 08:40" }]}
              actions={() => [
                { label: "סנכרון עכשיו", icon: "repeat", mutating: true, onClick: () => toast("הסנכרון הופעל בלחיצה שלך. התנועות יחכו לאישור ייבוא.", { tone: "info" }) },
                { label: "הסרת החיבור", icon: "trash", danger: true, mutating: true, onClick: () => open("confirm", { title: "הסרת חיבור", message: 'החיבור "בנק הדוגמה" יוסר.', impact: "תנועות שכבר יובאו נשארות. אפשר לחבר מחדש בכל עת.", confirmLabel: "הסרה", run: () => mock.setMark("conn:c1", "removed", "החיבור כבר הוסר."), done: "החיבור הוסר." }) },
              ]} />
          )}
        </Section>
      </Card>
    </div>
  );
}

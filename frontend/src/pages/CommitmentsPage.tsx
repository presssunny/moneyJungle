import { useState } from "react";
import { Link } from "react-router-dom";
import { MetricExplanation } from "../components/common/MetricExplanation";
import { TabbedHub } from "../components/common/TabbedHub";
import { Card } from "../components/common/Card";
import { Button } from "../components/common/Button";
import { Table } from "../components/common/Table";
import { AsyncSection } from "../components/common/AsyncSection";
import { Loading } from "../components/common/Loading";
import { CommitmentDecisionDialog } from "../components/calendar/CommitmentDecisionDialog";
import { EventAmount, EventChip } from "../components/calendar/EventBits";
import { decisionView } from "../components/calendar/calendarModel";
import { useAsync } from "../hooks/useAsync";
import { getCommitments, type Commitment } from "../services/journey.service";
import { formatDate } from "../utils/format";
import CalendarPage from "./CalendarPage";
import RecurringPage from "./RecurringPage";
import SubscriptionsPage from "./SubscriptionsPage";


function Agenda() {
  const resource = useAsync(getCommitments, []);
  const [selected, setSelected] = useState<Commitment | null>(null);

  return (
    <Card title="מה צפוי ומה כבר שולם">
      <p>
        חיובים רשומים שמועד התשלום שלהם עבר ובחודשיים הקרובים, לצד חיובי כרטיסי אשראי עתידיים ידועים. בדקו אילו חיובי עבר כבר שולמו,
        וחפיפה בין מנויים, תשלומים קבועים ואשראי.
      </p>
      <AsyncSection resource={resource} errorTitle="לא ניתן לטעון התחייבויות" skeleton={<Loading />}>
        {(events) =>
          events.length ? (
            <Table
              rows={events}
              rowKey={(e) => e.key}
              columns={[
                { key: "date", header: "תאריך", render: (e) => formatDate(e.date) },
                { key: "name", header: "התחייבות", render: (e) => <Link to={e.to}>{e.name}</Link> },
                {
                  key: "amount",
                  header: "סכום",
                  render: (e) => (
                    <span className="cal-table-amount">
                      <EventAmount amount={e.amount} basis={e.basis} />
                      <EventChip event={e} />
                    </span>
                  ),
                },
                {
                  key: "decision",
                  header: "בדיקה",
                  render: (e) => (
                    <span className="cal-table-decision">
                      <Button size="sm" variant="outline" onClick={() => setSelected(e)}>
                        {decisionView(e).text}
                      </Button>
                    </span>
                  ),
                },
              ]}
            />
          ) : (
            <p>לא רשומות התחייבויות. אין בכך אישור שלא יהיו הוצאות.</p>
          )
        }
      </AsyncSection>
      <CommitmentDecisionDialog
        commitment={selected}
        candidates={resource.data ?? []}
        onClose={() => setSelected(null)}
        onSaved={() => void resource.reload()}
      />
    </Card>
  );
}

export default function CommitmentsPage() {
  return (
    <>
      <MetricExplanation title="סכום ההתחייבויות ומאיפה הוא מגיע" metric="commitments" />
      <TabbedHub
        tabs={[
          { key: "agenda", label: "תשלומים ובדיקה", icon: "📅", element: <Agenda /> },
          { key: "calendar", label: "לוח שנה", icon: "🗓️", element: <CalendarPage /> },
          { key: "recurring", label: "תשלומים קבועים", icon: "🔁", element: <RecurringPage /> },
          { key: "subscriptions", label: "מנויים", icon: "📺", element: <SubscriptionsPage /> },
        ]}
      />
    </>
  );
}

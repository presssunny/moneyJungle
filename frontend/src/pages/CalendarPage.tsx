import { useEffect, useMemo, useState, useRef } from "react";
import { AsyncSection } from "../components/common/AsyncSection";
import { Button } from "../components/common/Button";
import { Card } from "../components/common/Card";
import { EmptyState } from "../components/common/EmptyState";
import { PageShell } from "../components/common/PageShell";
import { SegmentedControl } from "../components/common/SegmentedControl";
import { SkeletonChart, SkeletonKpiRow } from "../components/common/Skeleton";
import { certaintyLevel } from "../components/common/certainty";
import { SummaryCard } from "../components/dashboard/SummaryCard";
import { ReminderForm } from "../components/reminders/ReminderForm";
import { CalendarSources } from "../components/calendar/CalendarSources";
import { CommitmentDecisionDialog } from "../components/calendar/CommitmentDecisionDialog";
import { DayDrawer } from "../components/calendar/DayDrawer";
import { ExpectedIncomeList } from "../components/calendar/ExpectedIncomeList";
import { HorizonTimeline } from "../components/calendar/HorizonTimeline";
import { MonthAgenda } from "../components/calendar/MonthAgenda";
import { MonthGrid } from "../components/calendar/MonthGrid";
import { MonthTotals } from "../components/calendar/MonthTotals";
import { addDays, dayKey, daysInMonth, groupByDay, incomesOf, isDayKey } from "../components/calendar/calendarModel";
import { useMonth } from "../context/MonthContext";
import { useDesign } from "../design/designMode";
import { KnownSumText } from "../components/common/KnownSumText";
import { useAsync } from "../hooks/useAsync";
import { getWallet } from "../services/future.service";
import { getCommitmentsMonth, getFinancialStatus } from "../services/journey.service";
import type { Commitment, CommitmentsMonth } from "../types/journey.types";
import { formatKnownSum, formatMonthKey } from "../utils/format";
import "../styles/calendar.css";

type MonthView = "agenda" | "grid";
const VIEW_OPTIONS: Array<{ value: MonthView; label: string }> = [
  { value: "agenda", label: "רשימה" },
  { value: "grid", label: "לוח" },
];

const LEGEND: Array<{ level: ReturnType<typeof certaintyLevel>; text: string }> = [
  { level: certaintyLevel("verified"), text: "ידוע ממקור" },
  { level: certaintyLevel("user_reported"), text: "דיווח שלך" },
  { level: certaintyLevel("estimated"), text: "הערכה" },
  { level: certaintyLevel("unknown"), text: "לא ידוע" },
];

export default function CalendarPage() {
  const { year, month, monthKey } = useMonth();
  return <CalendarMonth key={monthKey} year={year} month={month} monthKey={monthKey} />;
}

function CalendarMonth({ year, month, monthKey }: { year: number; month: number; monthKey: string }) {
  const design = useDesign();
  const [reminderOpen, setReminderOpen] = useState(false);
  const [selectedDay, setSelectedDay] = useState<number | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [deciding, setDeciding] = useState<{ event: Commitment; candidates: Commitment[] } | null>(null);
  const [view, setView] = useState<MonthView>("agenda");

  // The month comes from the same list as the agenda (server): totals and the busiest day are not added up here.
  const schedule = useAsync(() => getCommitmentsMonth(monthKey), [monthKey], "לא הצלחנו לטעון את אירועי החודש");
  // Where the data comes from and how fresh it is (and the server's today when the month did not send one).
  const status = useAsync(getFinancialStatus, [], "לא הצלחנו לטעון את מקורות הנתונים");
  // UX2: the wallet's cards, only to mark a card bill whose digits are not confirmed (no figure is read from it). Design "0" fetches nothing.
  const wallet = useAsync(() => (design === "0" ? Promise.resolve(null) : getWallet(monthKey)), [design, monthKey]);
  const walletCards = design === "0" ? undefined : wallet.data?.cards;

  // "Today" is the server's — never the browser clock.
  const monthToday = schedule.data?.today;
  const statusToday: unknown = status.data?.today;
  const today = isDayKey(monthToday) ? dayKey(monthToday) : typeof statusToday === "string" && isDayKey(statusToday) ? dayKey(statusToday) : null;

  // "הקרוב" crosses month boundaries: load today's month and the month 30 days ahead.
  const horizonKeys = today ? [...new Set([today.slice(0, 7), addDays(today, 30).slice(0, 7)])] : [];
  const horizon = useAsync<CommitmentsMonth[]>(
    () => (horizonKeys.length ? Promise.all(horizonKeys.map((key) => getCommitmentsMonth(key))) : Promise.resolve([])),
    [horizonKeys.join(",")],
    "לא הצלחנו לטעון את הימים הקרובים"
  );

  useEffect(() => {
    setSelectedDay(null);
    setDrawerOpen(false);
  }, [monthKey]);

  const eventsByDay = useMemo(() => groupByDay(schedule.data?.events ?? [], monthKey), [schedule.data, monthKey]);
  const incomes = useMemo(() => incomesOf(schedule.data), [schedule.data]);
  const incomeByDay = useMemo(() => groupByDay(incomes, monthKey), [incomes, monthKey]);

  const totalDays = daysInMonth(year, month);
  const monthTotal = schedule.data?.total ?? { knownTotal: 0, unknownCount: 0 };
  const heaviest = schedule.data?.heaviestDay ? { day: Number(schedule.data.heaviestDay.date.slice(8, 10)), total: schedule.data.heaviestDay.total } : null;
  const eventCount = schedule.data?.events.length ?? 0;
  const selectedKey = selectedDay === null ? null : `${monthKey}-${String(selectedDay).padStart(2, "0")}`;

  // The day cell that opened the drawer: focus returns there after a check started from the drawer closes.
  const dayOpener = useRef<HTMLElement | null>(null);
  const fromDrawer = useRef(false);

  function openDay(day: number) {
    dayOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSelectedDay(day);
    setDrawerOpen(true);
  }

  function decide(event: Commitment, candidates?: Commitment[]) {
    // The drawer is a modal dialog too: close it so the check opens on its own layer.
    fromDrawer.current = drawerOpen;
    setDrawerOpen(false);
    setDeciding({ event, candidates: candidates ?? schedule.data?.events ?? [] });
  }

  // "הקרוב". Proposal B leads with it in the markup (not CSS order), so focus order follows what she sees.
  const horizonPane = (
          <Card className="cal-pane cal-pane-horizon">
            <HorizonTimeline today={today} months={horizon} pending={(schedule.loading && schedule.data === null) || (status.loading && status.data === null)} onDecide={(event, candidates) => decide(event, candidates)} cards={walletCards} />
          </Card>
  );

  function reloadAll() {
    void schedule.reload();
    void horizon.reload();
  }

  return (
    <PageShell
      toolbar={<Button onClick={() => setReminderOpen(true)}>+ תזכורת</Button>}
      summary={
        <AsyncSection resource={schedule} errorTitle="לא הצלחנו לטעון את סיכום החודש" skeleton={<SkeletonKpiRow count={3} label="טוען סיכום" />}>
          {(data) => (
            <div className="cal-summary">
              <div className="kpi-row">
                <SummaryCard
                  label="צפוי לצאת החודש"
                  value={eventCount ? formatKnownSum(monthTotal) : "אין נתונים"}
                  display={design === "0" || !eventCount ? undefined : <KnownSumText sum={monthTotal} />}
                  icon="📅"
                  tone={design === "0" ? "danger" : "default"}
                  sub={eventCount ? `${eventCount} אירועים` : undefined}
                  footnote={data.possibleCardOverlap ? "ייתכן שתשלום קבוע בכרטיס כלול גם בחיוב הכרטיס" : undefined}
                />
                <SummaryCard
                  label="היום העמוס"
                  value={heaviest ? `${heaviest.day} בחודש` : "—"}
                  icon="⚠️"
                  tone={heaviest ? "warning" : "default"}
                  sub={heaviest ? formatKnownSum(heaviest.total) : undefined}
                  onClick={heaviest ? () => openDay(heaviest.day) : undefined}
                />
                <SummaryCard label="ימים עם תשלומים" value={String(eventsByDay.size)} icon="🗓️" sub={`מתוך ${totalDays}`} />
              </div>
              {eventCount > 0 && <MonthTotals month={data} />}
            </div>
          )}
        </AsyncSection>
      }
    >
      <div className="cal-layout" data-view={view}>
        <div className="cal-view-switch">
          <SegmentedControl label="תצוגת החודש" options={VIEW_OPTIONS} value={view} onChange={(v) => setView(v as MonthView)} />
        </div>

        {design === "b" && horizonPane}

        <Card className="cal-pane cal-pane-grid">
          <header className="cal-section-head">
            <h3 className="cal-section-title">{formatMonthKey(monthKey)}</h3>
            <ul className="cal-legend" aria-label="מקרא">
              {LEGEND.map((item) => (
                <li key={item.text}>
                  <span className="cal-dot" data-level={item.level} aria-hidden="true" />
                  {item.text}
                </li>
              ))}
              <li>
                <span className="cal-income-marker" aria-hidden="true" />
                הכנסה צפויה
              </li>
            </ul>
          </header>
          <AsyncSection resource={schedule} errorTitle="לא הצלחנו לטעון את לוח החודש" skeleton={<SkeletonChart height={320} label="טוען את לוח החודש" />}>
            {() => (
              <MonthGrid
                year={year}
                month={month}
                eventsByDay={eventsByDay}
                incomeByDay={incomeByDay}
                today={today}
                selectedDay={drawerOpen ? selectedDay : null}
                onSelectDay={openDay}
              />
            )}
          </AsyncSection>
        </Card>

        {design !== "b" && horizonPane}

        <Card className="cal-pane cal-pane-agenda">
          <header className="cal-section-head">
            <h3 className="cal-section-title">כל ההתחייבויות ב{formatMonthKey(monthKey)}</h3>
          </header>
          <AsyncSection
            resource={schedule}
            errorTitle="לא הצלחנו לטעון את אירועי החודש"
            skeleton={<SkeletonChart height={240} label="טוען את אירועי החודש" />}
            isEmpty={() => eventsByDay.size === 0}
            emptyState={
              <EmptyState
                icon="📅"
                title="אין אירועים בחודש הזה"
                hint="תשלומים קבועים, מנויים, הלוואות, חיובי כרטיס ותזכורות יופיעו כאן לפי התאריך שלהם"
              />
            }
          >
            {() => (
              <MonthAgenda
                monthKey={monthKey}
                eventsByDay={eventsByDay}
                today={today}
                selectedDay={drawerOpen ? selectedDay : null}
                onOpenDay={openDay}
                onDecide={(event) => decide(event)}
                cards={walletCards}
              />
            )}
          </AsyncSection>
        </Card>
      </div>

      {incomes.length > 0 && (
        <Card className="cal-income-card">
          <header className="cal-section-head">
            <h3 className="cal-section-title cal-income-title">הכנסה צפויה</h3>
          </header>
          <p className="cal-hint">הכנסות שסימנת כקבועות, לפי הרישום האחרון. מוצגות בנפרד ולא מקוזזות מההתחייבויות או נספרות בהן.</p>
          <ExpectedIncomeList items={incomes} />
        </Card>
      )}

      {schedule.data && (
        <Card className="cal-sources-card">
          <CalendarSources month={schedule.data} status={status} hasServerToday={today !== null} />
        </Card>
      )}

      <DayDrawer
        day={drawerOpen ? selectedKey : null}
        today={today}
        events={selectedDay === null ? [] : eventsByDay.get(selectedDay) ?? []}
        incomes={selectedDay === null ? [] : incomeByDay.get(selectedDay) ?? []}
        onClose={() => setDrawerOpen(false)}
        onDecide={(event) => decide(event)}
      />

      <CommitmentDecisionDialog
        commitment={deciding?.event ?? null}
        candidates={deciding?.candidates ?? []}
        onClose={() => {
          setDeciding(null);
          if (fromDrawer.current) { fromDrawer.current = false; const el = dayOpener.current; if (el?.isConnected) setTimeout(() => el.focus(), 0); }
        }}
        onSaved={reloadAll}
      />

      <ReminderForm open={reminderOpen} onClose={() => setReminderOpen(false)} onSaved={reloadAll} />
    </PageShell>
  );
}

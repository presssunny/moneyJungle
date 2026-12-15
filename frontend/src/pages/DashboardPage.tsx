import { lazy, Suspense, useId, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "../components/common/Button";
import { FinancialPicturePanel } from "../components/common/FinancialPicturePanel";
import { Loading } from "../components/common/Loading";
import { SectionBoundary } from "../components/common/SectionBoundary";
import { CommandHero } from "../components/dashboard/CommandHero";
import { ActionCenterTile, AddDataPanel, Band, BalancesTile, FutureTile, LoansTile, MonthBand, NextDebitTile, SourcesBand, StatusTile, Tile } from "../components/dashboard/HomeSections";
import { useMonth } from "../context/MonthContext";
import { useAsync } from "../hooks/useAsync";
import { getBilling } from "../services/creditBilling.service";
import { getCharts, getDataAvailability, getSummary } from "../services/dashboard.service";
import { getWallet } from "../services/future.service";
import { getHomeStatus, listImportSessions } from "../services/journey.service";
import { formatMonthKey } from "../utils/format";
import "../styles/command-center.css";

const TrendTile = lazy(() => import("../components/dashboard/TrendTile"));

export default function DashboardPage() {
  const { monthKey } = useMonth();
  return <DashboardMonth key={monthKey} monthKey={monthKey} />;
}

function DashboardMonth({ monthKey }: { monthKey: string }) {
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const addId = useId();
  const state = useAsync(getHomeStatus, []);
  const summary = useAsync(() => getSummary(monthKey), [monthKey]);
  const availability = useAsync(getDataAvailability, []);
  const wallet = useAsync(() => getWallet(monthKey), [monthKey]);
  const sessions = useAsync(listImportSessions, []);
  const billing = useAsync(getBilling, [], undefined, ["credit", "bank", "imports", "documents"]);
  const coverage = summary.data?.financial?.coverage.state;
  const partialMonth = coverage === "partial" || coverage === "to_date" ? monthKey : null;

  return <div className="journey-page home-workspace command-center">
    <CommandHero monthKey={monthKey} state={state}>
      <Button aria-expanded={adding} aria-controls={addId} onClick={() => setAdding((v) => !v)}>הוספת מידע כספי</Button>
      <Button variant="outline" onClick={() => navigate("/check-in")}>בדיקת הכסף השבועית</Button>
    </CommandHero>
    {adding && <div className="bento"><AddDataPanel id={addId} /></div>}

    <MonthBand title={`החודש שנבחר — ${formatMonthKey(monthKey)}`} monthKey={monthKey} summary={summary} wallet={wallet} availability={availability} />
    <Band title="צפוי בקרוב" className="home-coming">
      <SectionBoundary title="החיוב הקרוב לא הוצג."><NextDebitTile wallet={wallet} billing={billing} today={state.data?.today ?? null} /></SectionBoundary>
      <SectionBoundary title="ההתחייבויות הקרובות לא הוצגו."><FutureTile state={state} cards={wallet.data?.cards} /></SectionBoundary>
    </Band>
    <Band title="מה כדאי לעשות עכשיו?" className="home-act">
      <ActionCenterTile state={state} summary={summary} wallet={wallet} sessions={sessions} />
    </Band>

    <details onToggle={(event) => setShowDetails(event.currentTarget.open)}>
      <summary>מצב הנתונים, מגמות ותכנון</summary>
      {showDetails && <>
        <Band title="יתרות ותכנון" className="home-today">
          <SectionBoundary title="מצב היום לא הוצג."><StatusTile state={state} /></SectionBoundary>
          <SectionBoundary title="היתרות לא הוצגו."><BalancesTile state={state} /></SectionBoundary>
          <SectionBoundary title="ההלוואות לא הוצגו."><LoansTile summary={summary} /></SectionBoundary>
        </Band>
        <Trends monthKey={monthKey} partialMonth={partialMonth} />
        <SourcesBand state={state} sessions={sessions} />
        {state.data?.picture && <FinancialPicturePanel picture={state.data.picture} compact onSaved={state.reload} />}
      </>}
    </details>
  </div>;
}

function Trends({ monthKey, partialMonth }: { monthKey: string; partialMonth: string | null }) {
  const charts = useAsync(() => getCharts(monthKey), [monthKey]);
  return <Band title="מגמות" className="home-trends">
    <Tile span={12} title="הכנסות והוצאות — שישה חודשים" className="cc-trend">
      <SectionBoundary title="הגרף לא הוצג."><Suspense fallback={<Loading />}><TrendTile charts={charts} partialMonth={partialMonth} /></Suspense></SectionBoundary>
    </Tile>
  </Band>;
}

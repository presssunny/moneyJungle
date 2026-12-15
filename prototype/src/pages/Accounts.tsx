import { useSearchParams } from "react-router-dom";
import { TABS } from "../app/registry";
import { Hub } from "../chrome/PageParts";
import { CoverageBar } from "../components/CoverageChips";
import { BankTab, ReconcileTab } from "./Bank";
import { ConnectionsTab } from "./Connections";
import { CreditTab } from "./Credit";
import { GoalsPage } from "./Goals";
import { LoansTab } from "./Loans";

export function AccountsPage() {
  const [params] = useSearchParams();
  const tab = params.get("tab");
  // 03 §4: savings and assets belong to יעדים only; the Accounts hub shows no second copy.
  if (tab === "savings" || tab === "assets") return <GoalsPage />;
  return (
    <Hub title="חשבונות" subtitle="כרטיסי אשראי, בנק, חיבורים והלוואות" tabs={TABS.accounts}>
      {(t) => <><CoverageBar scope="accounts" accounts />{t === "bank" ? <BankTab /> : t === "reconcile" ? <ReconcileTab /> : t === "connections" ? <ConnectionsTab /> : t === "loans" ? <LoansTab /> : <CreditTab />}</>}
    </Hub>
  );
}

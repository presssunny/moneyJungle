import { Navigate, Route, Routes, useLocation, useSearchParams } from "react-router-dom";
import { AppLayout } from "../chrome/AppLayout";
import { LEGACY } from "./registry";
import { CrmLayout, CrmCustomerDetail, CrmCustomers, RequireCrmAccess } from "../pages/Crm";
import { LoginPage, OnboardingPage } from "../pages/Auth";
import { AccountsPage } from "../pages/Accounts";
import { BudgetsPage } from "../pages/Budgets";
import { CommitmentsPage } from "../pages/Commitments";
import { HomePage } from "../pages/Home";
import { ReportsPage } from "../pages/Reports";
import { SettingsPage } from "../pages/Settings";
import { TransactionsPage } from "../pages/Transactions";
import { ActivityPage, AlertsPage, AssistantPage, CheckInPage, DataPage, DocumentsPage, ManagePage, ReviewPage } from "../pages/Misc";
import { ImportsPage } from "../pages/Imports";

/** Keeps query and hash like the product's LegacyRedirect; the tab from the target wins. */
function LegacyRedirect({ to }: { to: string }) {
  const loc = useLocation();
  const [params] = useSearchParams();
  const [path, query] = to.split("?");
  const merged = new URLSearchParams(params);
  new URLSearchParams(query ?? "").forEach((v, k) => merged.set(k, v));
  const qs = merged.toString();
  return <Navigate to={`${path}${qs ? `?${qs}` : ""}${loc.hash}`} replace />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/gate" element={<Navigate to="/login" replace />} />
      <Route element={<AppLayout />}>
        <Route path="/" element={<HomePage />} />
        <Route path="/transactions" element={<TransactionsPage />} />
        <Route path="/budgets" element={<BudgetsPage />} />
        <Route path="/accounts" element={<AccountsPage />} />
        <Route path="/reports" element={<ReportsPage />} />
        <Route path="/manage" element={<ManagePage />} />
        {Object.entries(LEGACY).map(([from, to]) => <Route key={from} path={from} element={<LegacyRedirect to={to} />} />)}
        <Route path="/alerts" element={<AlertsPage />} />
        <Route path="/documents" element={<DocumentsPage />} />
        <Route path="/onboarding" element={<OnboardingPage />} />
        <Route path="/imports" element={<ImportsPage />} />
        <Route path="/data" element={<DataPage />} />
        <Route path="/review" element={<ReviewPage />} />
        <Route path="/assistant" element={<AssistantPage />} />
        <Route path="/activity" element={<ActivityPage />} />
        <Route path="/check-in" element={<CheckInPage />} />
        <Route path="/commitments" element={<CommitmentsPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
      <Route path="/crm" element={<RequireCrmAccess><CrmLayout /></RequireCrmAccess>}>
        <Route index element={<Navigate to="customers" replace />} />
        <Route path="customers" element={<CrmCustomers />} />
        <Route path="customers/:id" element={<CrmCustomerDetail />} />
      </Route>
    </Routes>
  );
}

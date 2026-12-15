import { useDialogs, type DialogEntry } from "../state/dialogs";
import { ConfirmDialog, MoreSheet, Palette } from "./Basic";
import { AlertDetail, CategoryDrawer, DayDrawer, GapSheet, LoanSchedule, MetricExplanation } from "./Drawers";
import { InsideDrawer, RuleMatches, SettlementDialog } from "./Extra";
import { AssetForm, AssignCategory, BudgetForm, CardForm, CategoryForm, CategoryPicker, CloseLoan, CommitmentDecision, ConnectDialog, CustomerForm, DepositForm, DocumentPreview, EarlyRepayment, ExpenseEditor, GoalForm, ImportDecision, LoanCelebration, PaymentMethodForm, PlanPreview, QuoteDialog, RecurringForm, ReminderForm, RuleForm } from "./Forms";
import { FamilyMemberWizard, QuickAdd } from "./Wizards";

function Entry({ e }: { e: DialogEntry }) {
  switch (e.kind) {
    case "confirm": return <ConfirmDialog spec={e.props} />;
    case "expenseEditor": return <ExpenseEditor {...e.props} />;
    case "assignCategory": return <AssignCategory {...e.props} />;
    case "categoryPicker": return <CategoryPicker {...e.props} />;
    case "reminder": return <ReminderForm {...e.props} />;
    case "commitmentDecision": return <CommitmentDecision {...e.props} />;
    case "planPreview": return <PlanPreview {...e.props} />;
    case "importDecision": return <ImportDecision {...e.props} />;
    case "earlyRepayment": return <EarlyRepayment {...e.props} />;
    case "quote": return <QuoteDialog {...e.props} />;
    case "closeLoan": return <CloseLoan {...e.props} />;
    case "loanCelebration": return <LoanCelebration {...e.props} />;
    case "connect": return <ConnectDialog {...e.props} />;
    case "documentPreview": return <DocumentPreview {...e.props} />;
    case "dayDrawer": return <DayDrawer {...e.props} />;
    case "loanSchedule": return <LoanSchedule {...e.props} />;
    case "metric": return <MetricExplanation {...e.props} />;
    case "inside": return <InsideDrawer {...e.props} />;
    case "familyWizard": return <FamilyMemberWizard />;
    case "quickAdd": return <QuickAdd />;
    case "cardForm": return <CardForm {...e.props} />;
    case "categoryDrawer": return <CategoryDrawer {...e.props} />;
    case "budgetForm": return <BudgetForm {...e.props} />;
    case "moreSheet": return <MoreSheet />;
    case "palette": return <Palette />;
    case "gapSheet": return <GapSheet {...e.props} />;
    case "customerForm": return <CustomerForm {...e.props} />;
    case "alertDetail": return <AlertDetail {...e.props} />;
    case "goalForm": return <GoalForm {...e.props} />;
    case "depositForm": return <DepositForm {...e.props} />;
    case "assetForm": return <AssetForm {...e.props} />;
    case "recurringForm": return <RecurringForm {...e.props} />;
    case "ruleForm": return <RuleForm />;
    case "ruleMatches": return <RuleMatches {...e.props} />;
    case "categoryForm": return <CategoryForm />;
    case "paymentMethodForm": return <PaymentMethodForm {...e.props} />;
    case "settlement": return <SettlementDialog {...e.props} />;
  }
}

export function DialogHost() {
  const { stack } = useDialogs();
  return <>{stack.map((e) => <Entry key={e.id} e={e} />)}</>;
}

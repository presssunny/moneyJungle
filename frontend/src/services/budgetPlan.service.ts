import type {
  BudgetBasis,
  BudgetPlanDetail,
  BudgetPlanSummary,
  BudgetSuggestions,
  ExcludedRow,
  PlanApplyResult,
  PlanPreview,
  PlanRequest,
} from "../types/models";
import { api } from "./api";

/** Smart historical budget. Every figure is the server's; this file only carries requests. */

export async function getBudgetSuggestions(basis: BudgetBasis, excluded: ExcludedRow[]): Promise<BudgetSuggestions> {
  const exclude = excluded.map((r) => `${r.kind}:${r.id}`).join(",");
  const { data } = await api.get("/budgets/suggestions", { params: exclude ? { basis, exclude } : { basis } });
  return data;
}

export async function previewBudgetPlan(body: PlanRequest): Promise<PlanPreview> {
  const { data } = await api.post("/budgets/plan/preview", body);
  return data;
}

/** Writes exactly the previewed plan or nothing; a 409 means the data changed since the preview. */
export async function applyBudgetPlan(body: PlanRequest & { previewToken: string }): Promise<PlanApplyResult> {
  const { data } = await api.post("/budgets/plan/apply", body);
  return data;
}

export async function listBudgetPlans(): Promise<BudgetPlanSummary[]> {
  const { data } = await api.get("/budgets/plans");
  return data;
}

export async function getBudgetPlan(id: number): Promise<BudgetPlanDetail> {
  const { data } = await api.get(`/budgets/plans/${id}`);
  return data;
}

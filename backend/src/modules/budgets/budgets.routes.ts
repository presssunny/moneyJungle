import { Request, Response, Router } from "express";
import { gateAuth } from "../../middlewares/gateAuth.middleware";
import { validate } from "../../middlewares/validation.middleware";
import { asyncHandler } from "../../utils/asyncHandler";
import { IdParam, MonthQuery, idParamSchema, monthQuerySchema, resolveMonth, validatedBody, validatedParams, validatedQuery } from "../../utils/validation.utils";
import { budgetPlans } from "./budgetPlan.service";
import { budgetsService } from "./budgets.service";
import {
  ApplyPlanBody,
  CopyBudgetsBody,
  PlanBody,
  SuggestionsQuery,
  UpsertBudgetBody,
  applyPlanSchema,
  copyBudgetsSchema,
  planSchema,
  suggestionsQuerySchema,
  upsertBudgetSchema,
} from "./budgets.validation";

export const budgetsRoutes = Router();

budgetsRoutes.use(gateAuth);

// ---- Smart historical budget: read-only advice, read-only preview, approval of exactly the preview ----
budgetsRoutes.get(
  "/suggestions",
  validate({ query: suggestionsQuerySchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const { basis, exclude } = validatedQuery<SuggestionsQuery>(req);
    res.json(await budgetPlans.suggestions(req.userId!, basis, undefined, exclude ?? []));
  })
);

budgetsRoutes.post(
  "/plan/preview",
  validate({ body: planSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await budgetPlans.preview(req.userId!, validatedBody<PlanBody>(req)));
  })
);

budgetsRoutes.post(
  "/plan/apply",
  validate({ body: applyPlanSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await budgetPlans.apply(req.userId!, validatedBody<ApplyPlanBody>(req)));
  })
);

budgetsRoutes.get(
  "/plans",
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await budgetPlans.list(req.userId!));
  })
);

budgetsRoutes.get(
  "/plans/:id",
  validate({ params: idParamSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = validatedParams<IdParam>(req);
    res.json(await budgetPlans.get(req.userId!, id));
  })
);

budgetsRoutes.get(
  "/",
  validate({ query: monthQuerySchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const { year, month } = resolveMonth((req.validated?.query ?? {}) as MonthQuery);
    res.json(await budgetsService.list(req.userId!, year, month));
  })
);

budgetsRoutes.put(
  "/",
  validate({ body: upsertBudgetSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const body = validatedBody<UpsertBudgetBody>(req);
    res.json(await budgetsService.upsert(req.userId!, body));
  })
);

budgetsRoutes.post(
  "/copy-previous",
  validate({ body: copyBudgetsSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const body = validatedBody<CopyBudgetsBody>(req);
    res.json(await budgetsService.copyFromPrevious(req.userId!, body));
  })
);

budgetsRoutes.delete(
  "/:id",
  validate({ params: idParamSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = validatedParams<IdParam>(req);
    await budgetsService.remove(req.userId!, id);
    res.json({ ok: true });
  })
);

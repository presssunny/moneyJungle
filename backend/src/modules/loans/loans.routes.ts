import { Request, Response, Router } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import { loanReconciliation, matchSchema, reconciliationQuery, unmatchSchema } from "./loanReconciliation.service";
import { gateAuth } from "../../middlewares/gateAuth.middleware";
import { SPREADSHEET_KINDS, uploadFile } from "../../middlewares/upload.middleware";
import { validate } from "../../middlewares/validation.middleware";
import { idParamSchema } from "../../utils/validation.utils";
import { loansController } from "./loans.controller";
import { closeLoanSchema, createLoanSchema, updateLoanSchema } from "./loans.validation";

export const loansRoutes = Router();

loansRoutes.use(gateAuth);
loansRoutes.get("/", loansController.list);
loansRoutes.post("/", validate({ body: createLoanSchema }), loansController.create);

/** Upload the bank's amortisation table; it becomes the loan's source of truth. */
loansRoutes.post("/schedule/import", ...uploadFile(SPREADSHEET_KINDS), loansController.importSchedule);

/** M7.4: installments against confirmed bank repayments — read-only overlay; matches only with `confirm: true`. */
loansRoutes.get("/reconciliation", asyncHandler(async (req: Request, res: Response) => {
  res.json(await loanReconciliation.overview(req.userId!, reconciliationQuery.parse(req.query)));
}));
loansRoutes.post("/reconciliation/match", validate({ body: matchSchema }), asyncHandler(async (req: Request, res: Response) => {
  res.json(await loanReconciliation.match(req.userId!, req.body));
}));
loansRoutes.post("/reconciliation/unmatch", validate({ body: unmatchSchema }), asyncHandler(async (req: Request, res: Response) => {
  res.json(await loanReconciliation.unmatch(req.userId!, req.body));
}));

loansRoutes.get("/:id/schedule", validate({ params: idParamSchema }), loansController.schedule);
loansRoutes.get(
  "/:id/early-repayment",
  validate({ params: idParamSchema }),
  loansController.earlyRepayment
);
loansRoutes.post(
  "/:id/close",
  validate({ params: idParamSchema, body: closeLoanSchema }),
  loansController.close
);
loansRoutes.patch(
  "/:id",
  validate({ params: idParamSchema, body: updateLoanSchema }),
  loansController.update
);
loansRoutes.delete("/:id", validate({ params: idParamSchema }), loansController.remove);

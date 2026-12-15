import { Request, Response, Router } from "express";
import { gateAuth } from "../../middlewares/gateAuth.middleware";
import { STATEMENT_KINDS, uploadFile } from "../../middlewares/upload.middleware";
import { validate } from "../../middlewares/validation.middleware";
import { ApiError } from "../../utils/ApiError";
import { asyncHandler } from "../../utils/asyncHandler";
import { IdParam, idParamSchema, validatedBody, validatedParams } from "../../utils/validation.utils";
import { accountBalanceService } from "./accountBalance.service";
import { cardChargeReport } from "./cardChargeReport.service";
import { stageLegacyImport } from "../imports/legacyImportAdapter";
import { bankService } from "./bank.service";
import { reconciliationService } from "./reconciliation.service";
import { classifySchema, incomeClassification, overviewQuery, revertSchema } from "./incomeClassification.service";
import { cashAllocateSchema, cashUnallocateSchema, outgoingClassification, outgoingClassifySchema, outgoingOverviewQuery, outgoingRevertSchema } from "./outgoingClassification.service";
import {
  CreateBankAccountBody,
  CreateBankTransactionBody,
  ReconcileExpenseBody,
  ReconcileIncomeBody,
  ReconcileLoanBody,
  SetAnchorBody,
  UpdateBankAccountBody,
  createBankAccountSchema,
  createBankTransactionSchema,
  reconcileExpenseSchema,
  reconcileIncomeSchema,
  reconcileLoanSchema,
  setAnchorSchema,
  updateBankAccountSchema,
} from "./bank.validation";

export const bankRoutes = Router();

bankRoutes.use(gateAuth);

/** Read-only: un-itemized bank card charges beside the itemized card charges of the same days (possible double count). */
bankRoutes.get(
  "/card-charge-report",
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await cardChargeReport(req.userId!));
  })
);

bankRoutes.get(
  "/accounts",
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await bankService.listAccounts(req.userId!));
  })
);

/** Statements taken in for an account: period covered and printed balances. */
bankRoutes.get(
  "/accounts/:id/statements",
  validate({ params: idParamSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = validatedParams<IdParam>(req);
    res.json(await bankService.listStatements(req.userId!, id));
  })
);

/**
 * State the balance the bank shows as of a date. Anchors the account when the
 * statement files carry no printed balance column.
 */
bankRoutes.post(
  "/accounts/:id/anchor",
  validate({ params: idParamSchema, body: setAnchorSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = validatedParams<IdParam>(req);
    const body = validatedBody<SetAnchorBody>(req);
    res.json(await bankService.setAnchor(req.userId!, id, body.balance, body.asOf));
  })
);

/** Recompute the balance from scratch — safe to call at any time. */
bankRoutes.post(
  "/accounts/:id/recompute",
  validate({ params: idParamSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = validatedParams<IdParam>(req);
    res.json(await accountBalanceService.recompute(req.userId!, id));
  })
);

bankRoutes.post(
  "/accounts",
  validate({ body: createBankAccountSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const body = validatedBody<CreateBankAccountBody>(req);
    res.status(201).json(await bankService.createAccount(req.userId!, body));
  })
);

bankRoutes.patch(
  "/accounts/:id",
  validate({ params: idParamSchema, body: updateBankAccountSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = validatedParams<IdParam>(req);
    const body = validatedBody<UpdateBankAccountBody>(req);
    res.json(await bankService.updateAccount(req.userId!, id, body));
  })
);

bankRoutes.delete(
  "/accounts/:id",
  validate({ params: idParamSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = validatedParams<IdParam>(req);
    await bankService.removeAccount(req.userId!, id);
    res.json({ ok: true });
  })
);

bankRoutes.get(
  "/accounts/:id/transactions",
  validate({ params: idParamSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = validatedParams<IdParam>(req);
    res.json(await bankService.listTransactions(req.userId!, id));
  })
);

bankRoutes.post(
  "/accounts/:id/transactions",
  validate({ params: idParamSchema, body: createBankTransactionSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = validatedParams<IdParam>(req);
    const body = validatedBody<CreateBankTransactionBody>(req);
    res.status(201).json(await bankService.createTransaction(req.userId!, id, body));
  })
);

bankRoutes.post(
  "/accounts/:id/import",
  ...uploadFile(STATEMENT_KINDS),
  validate({ params: idParamSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    if (!req.file) throw ApiError.badRequest("יש לצרף קובץ אקסל או PDF של דף החשבון");
    const { id } = validatedParams<IdParam>(req);
    await stageLegacyImport(req,res,{kind:"bank",accountId:id});
  })
);

bankRoutes.delete(
  "/transactions/:id",
  validate({ params: idParamSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = validatedParams<IdParam>(req);
    await bankService.removeTransaction(req.userId!, id);
    res.json({ ok: true });
  })
);

// ---------- Incoming money (M6): every deposit, what it counts as, and her explicit decisions ----------

bankRoutes.get(
  "/incoming",
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await incomeClassification.overview(req.userId!, overviewQuery.parse(req.query)));
  })
);
/** Nothing is classified without `confirm: true`; each decision keeps its history and can be reverted. */
bankRoutes.post(
  "/incoming/classify",
  validate({ body: classifySchema }),
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await incomeClassification.classify(req.userId!, req.body));
  })
);
bankRoutes.post(
  "/incoming/revert",
  validate({ body: revertSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await incomeClassification.revert(req.userId!, req.body));
  })
);

// ---------- Outgoing money (M7.3): every withdrawal, what it counts as, her decisions and cash associations ----------

bankRoutes.get(
  "/outgoing",
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await outgoingClassification.overview(req.userId!, outgoingOverviewQuery.parse(req.query)));
  })
);
const outgoingPost = (path: string, schema: Parameters<typeof validate>[0]["body"], run: (userId: number, body: unknown) => Promise<unknown>) =>
  bankRoutes.post(path, validate({ body: schema }), asyncHandler(async (req: Request, res: Response) => { res.json(await run(req.userId!, req.body)); }));
outgoingPost("/outgoing/classify", outgoingClassifySchema, (u, b) => outgoingClassification.classify(u, b));
outgoingPost("/outgoing/revert", outgoingRevertSchema, (u, b) => outgoingClassification.revert(u, b));
outgoingPost("/outgoing/cash-allocate", cashAllocateSchema, (u, b) => outgoingClassification.allocateCash(u, b));
outgoingPost("/outgoing/cash-unallocate", cashUnallocateSchema, (u, b) => outgoingClassification.unallocateCash(u, b));

// ---------- Reconciliation: surface imported bank rows into the right tabs ----------

bankRoutes.get(
  "/reconciliation",
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await reconciliationService.getReconciliation(req.userId!));
  })
);

/**
 * Give every imported bank row a financial meaning in one pass, and make the
 * records in the other tabs agree with it. Also back-fills statements imported
 * before the resolver existed, whose rows are still pending and therefore missing
 * from every figure in the app.
 */
bankRoutes.post(
  "/reconciliation/auto",
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await reconciliationService.resolveAll(req.userId!));
  })
);

/**
 * Loan activity exactly as the statement reports it: principal, interest and
 * combined payments per loan reference, plus loans received. Derived from
 * `bank_transactions`, so it can never drift from the reconciliation screen.
 */
bankRoutes.get(
  "/reconciliation/loans",
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await reconciliationService.loanActivityFromStatement(req.userId!));
  })
);

bankRoutes.post(
  "/reconciliation/:id/income",
  validate({ params: idParamSchema, body: reconcileIncomeSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = validatedParams<IdParam>(req);
    const body = validatedBody<ReconcileIncomeBody>(req);
    res.status(201).json(await reconciliationService.linkIncome(req.userId!, id, body));
  })
);

bankRoutes.post(
  "/reconciliation/:id/expense",
  validate({ params: idParamSchema, body: reconcileExpenseSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = validatedParams<IdParam>(req);
    const body = validatedBody<ReconcileExpenseBody>(req);
    res.status(201).json(await reconciliationService.linkExpense(req.userId!, id, body));
  })
);

bankRoutes.post(
  "/reconciliation/loan",
  validate({ body: reconcileLoanSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const body = validatedBody<ReconcileLoanBody>(req);
    res.status(201).json(await reconciliationService.linkLoan(req.userId!, body));
  })
);

bankRoutes.post(
  "/reconciliation/:id/exclude",
  validate({ params: idParamSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = validatedParams<IdParam>(req);
    res.json(await reconciliationService.exclude(req.userId!, id));
  })
);

bankRoutes.post(
  "/reconciliation/:id/reset",
  validate({ params: idParamSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = validatedParams<IdParam>(req);
    await reconciliationService.reset(req.userId!, id);
    res.json({ ok: true });
  })
);

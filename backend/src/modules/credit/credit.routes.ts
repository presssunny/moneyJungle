import { Request, Response, Router } from "express";
import { gateAuth } from "../../middlewares/gateAuth.middleware";
import { SPREADSHEET_KINDS, uploadFile } from "../../middlewares/upload.middleware";
import { validate } from "../../middlewares/validation.middleware";
import { ApiError } from "../../utils/ApiError";
import { asyncHandler } from "../../utils/asyncHandler";
import { IdParam, idParamSchema, validatedBody, validatedParams } from "../../utils/validation.utils";
import { stageLegacyImport } from "../imports/legacyImportAdapter";
import { creditService } from "./credit.service";
import { z } from "zod";
import { CARD_ISSUER_CHOICES } from "../bank/bankParser.service";
import { walletService } from "./wallet.service";
import { cardIdentity } from "../cardSettlement/cardIdentity.service";
import { settlementEngine } from "../cardSettlement/settlementEngine.service";
import { billingQuery, creditBilling } from "./creditBilling.service";
import { monthQuerySchema, resolveMonth, validatedQuery, type MonthQuery } from "../../utils/validation.utils";
import {
  UpdateCreditTransactionBody,
  UploadImportBody,
  updateCreditTransactionSchema,
  uploadImportSchema,
} from "./credit.validation";

export const creditRoutes = Router();

creditRoutes.use(gateAuth);

// A fixed list: a free-text company (or the card's own name) matches no bank line, and its bill would count twice.
const cardSchema = z.object({ name: z.string().trim().min(1).max(80), issuer: z.enum(CARD_ISSUER_CHOICES),
  // null: she does not know the digits (C2) — the card is kept as "digits unknown", never filled in from a file.
  lastFour: z.string().regex(/^\d{4}$/).nullable(), billingDay: z.number().int().min(1).max(31).nullable().optional() });
const assignmentSchema = z.object({ cardId: z.number().int().positive().nullable() });

// ---------- Card billing (M7.1): terms, statements and confirmed repayment allocations — never inferred ----------
creditRoutes.get("/billing", asyncHandler(async (req, res) => { res.json(await creditBilling.overview(req.userId!, billingQuery.parse(req.query))); }));
for (const [path, run] of [
  ["/billing/terms", creditBilling.setTerms], ["/billing/terms/end", creditBilling.endTerms], ["/billing/terms/remove", creditBilling.removeTerms],
  ["/billing/statements", creditBilling.addStatement], ["/billing/statements/remove", creditBilling.removeStatement],
  ["/billing/allocate", creditBilling.allocate], ["/billing/release", creditBilling.release],
] as const) creditRoutes.post(path, asyncHandler(async (req, res) => { res.json(await run(req.userId!, req.body)); }));

creditRoutes.get("/wallet", validate({ query: monthQuerySchema }), asyncHandler(async (req, res) => {
  const { year, month } = resolveMonth(validatedQuery<MonthQuery>(req));
  res.json(await walletService.list(req.userId!, year, month));
}));
creditRoutes.get("/cards", asyncHandler(async (req, res) => {
  res.json(await walletService.cards(req.userId!));
}));
// C2, read-only: each card's identifiers by kind and the warnings (duplicates, differing digits) — nothing is merged.
creditRoutes.get("/cards/identity", asyncHandler(async (req, res) => {
  res.json(await cardIdentity.overview(req.userId!));
}));

// ---------- C3: card-settlement matches — suggested, previewed, and only ever approved by her ----------
const settlementSchema = z.object({
  bankTransactionId: z.number().int().positive(), cardId: z.number().int().positive(),
  chargeDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), explanationIds: z.array(z.number().int().positive()).max(50).default([]),
});
const approvalSchema = settlementSchema.extend({ token: z.string().min(1).max(200), consent: z.literal(true) });
const rejectionSchema = settlementSchema.extend({ token: z.string().min(1).max(200) });
const revokeSchema = z.object({ version: z.number().int().min(0) });
creditRoutes.get("/settlements", asyncHandler(async (req, res) => { res.json(await settlementEngine.list(req.userId!)); }));
creditRoutes.get("/settlements/suggestions", asyncHandler(async (req, res) => { res.json(await settlementEngine.suggestions(req.userId!)); }));
const explanationQuerySchema = z.object({ cardId: z.coerce.number().int().positive() });
creditRoutes.get("/settlements/explanation-options", validate({ query: explanationQuerySchema }), asyncHandler(async (req, res) => {
  res.json(await settlementEngine.explanationOptions(req.userId!, validatedQuery<z.infer<typeof explanationQuerySchema>>(req).cardId));
}));
creditRoutes.post("/settlements/preview", validate({ body: settlementSchema }), asyncHandler(async (req, res) => {
  res.json(await settlementEngine.preview(req.userId!, validatedBody<z.infer<typeof settlementSchema>>(req)));
}));
creditRoutes.post("/settlements/approve", validate({ body: approvalSchema }), asyncHandler(async (req, res) => {
  const { token, consent, ...input } = validatedBody<z.infer<typeof approvalSchema>>(req);
  res.status(201).json(await settlementEngine.approve(req.userId!, input, token, consent));
}));
creditRoutes.post("/settlements/reject", validate({ body: rejectionSchema }), asyncHandler(async (req, res) => {
  const { token, ...input } = validatedBody<z.infer<typeof rejectionSchema>>(req);
  res.status(201).json(await settlementEngine.reject(req.userId!, input, token));
}));
creditRoutes.post("/settlements/:id/revoke", validate({ params: idParamSchema, body: revokeSchema }), asyncHandler(async (req, res) => {
  res.json(await settlementEngine.revoke(req.userId!, validatedParams<IdParam>(req).id, validatedBody<z.infer<typeof revokeSchema>>(req).version));
}));
creditRoutes.post("/cards", validate({ body: cardSchema }), asyncHandler(async (req, res) => {
  res.status(201).json(await walletService.create(req.userId!, validatedBody<z.infer<typeof cardSchema>>(req)));
}));
creditRoutes.patch("/cards/:id", validate({ params: idParamSchema, body: cardSchema }), asyncHandler(async (req, res) => {
  res.json(await walletService.update(req.userId!, validatedParams<IdParam>(req).id, validatedBody<z.infer<typeof cardSchema>>(req)));
}));
creditRoutes.patch("/imports/:id/card", validate({ params: idParamSchema, body: assignmentSchema }), asyncHandler(async (req, res) => {
  res.json(await walletService.assign(req.userId!, validatedParams<IdParam>(req).id, validatedBody<z.infer<typeof assignmentSchema>>(req).cardId));
}));
creditRoutes.patch("/transactions/:id/card", validate({ params: idParamSchema, body: assignmentSchema }), asyncHandler(async (req, res) => {
  res.json(await walletService.assignTransaction(req.userId!, validatedParams<IdParam>(req).id, validatedBody<z.infer<typeof assignmentSchema>>(req).cardId));
}));

creditRoutes.get(
  "/imports",
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await creditService.listImports(req.userId!));
  })
);

creditRoutes.post(
  "/imports",
  ...uploadFile(SPREADSHEET_KINDS),
  validate({ body: uploadImportSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    if (!req.file) throw ApiError.badRequest("יש לצרף קובץ אקסל");
    const body = validatedBody<UploadImportBody>(req);
    await stageLegacyImport(req,res,{kind:"credit",...(body.cardId?{cardId:body.cardId}:{})});
  })
);

creditRoutes.get(
  "/imports/:id",
  validate({ params: idParamSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = validatedParams<IdParam>(req);
    res.json(await creditService.getImport(req.userId!, id));
  })
);

creditRoutes.patch(
  "/imports/:id/confirm",
  validate({ params: idParamSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = validatedParams<IdParam>(req);
    res.json(await creditService.confirmImport(req.userId!, id));
  })
);

creditRoutes.delete(
  "/imports/:id",
  validate({ params: idParamSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = validatedParams<IdParam>(req);
    await creditService.removeImport(req.userId!, id);
    res.json({ ok: true });
  })
);

creditRoutes.post(
  "/recategorize",
  asyncHandler(async (req: Request, res: Response) => {
    res.json(await creditService.recategorize(req.userId!));
  })
);

creditRoutes.patch(
  "/transactions/:id",
  validate({ params: idParamSchema, body: updateCreditTransactionSchema }),
  asyncHandler(async (req: Request, res: Response) => {
    const { id } = validatedParams<IdParam>(req);
    const { categoryId } = validatedBody<UpdateCreditTransactionBody>(req);
    res.json(await creditService.updateTransaction(req.userId!, id, categoryId));
  })
);

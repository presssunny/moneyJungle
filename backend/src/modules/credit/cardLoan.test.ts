import { describe, expect, it } from "vitest";
import { summarizeWallet } from "./wallet.service";
import { applyCardLoanAnswer, findCardLoans, type ParsedCreditRow } from "./creditParser.service";
import { planCardLoanChanges } from "./cardLoan";
import type { WalletTransaction } from "../../types/planning.types";

const wallet = (over: Partial<WalletTransaction>): WalletTransaction => ({
  id: 1, cardId: 1, amount: 100, businessName: "x", billingDate: "2026-12-01", transactionDate: "2026-12-01",
  chargeDate: null, categoryName: "לא מסווג", transactionType: "regular", paymentCount: 1, ...over,
});
const row = (over: Partial<ParsedCreditRow>): ParsedCreditRow => ({
  transactionDate: new Date("2026-07-01"), chargeDate: null, businessName: "חנות", amount: 100, paymentCount: 1,
  installmentNumber: null, transactionType: "regular", sourceType: "רגילה", sourceNote: "", raw: {}, ...over,
});
// The shape of Cal's loan outside the credit line, as its statement columns state it.
const LOAN = "הלוואה מחוץ למסגרת";
const proceeds = row({ businessName: LOAN, amount: -60000, chargeDate: new Date("2026-07-24"), transactionType: "refund", sourceType: "זיכוי", sourceNote: "החזר מיידי" });
const repayment = (amount: number) => row({ businessName: LOAN, amount, paymentCount: 84, transactionType: "credit", sourceType: "רכישה בקרדיט", sourceNote: "עסקה ב-84 תשלומי קרדיט" });

describe("card loans: spending and cash flow kept apart", () => {
  it("a loan's proceeds and repayments are not spending; a dated repayment stays in the coming charges, revolving credit does not", () => {
    const rows = [
      wallet({ id: 1, amount: 200, chargeDate: "2026-12-10" }),
      wallet({ id: 2, amount: 980, transactionType: "loan_repayment", chargeDate: "2026-12-10" }),
      wallet({ id: 3, amount: -60000, transactionType: "loan_proceeds", chargeDate: "2026-12-10" }),
      wallet({ id: 4, amount: -13000, transactionType: "financing", chargeDate: "2026-12-10" }),
      wallet({ id: 5, amount: -50, transactionType: "refund", chargeDate: "2026-12-10" }),
    ];
    const summary = summarizeWallet(rows, "2026-12", "2026-11", "2026-12-03");
    expect(summary.total).toBe(150);
    expect(summary.transactions.map((r) => r.id)).toEqual([1, 5]);
    expect(summary.nextCharge).toEqual({ date: "2026-12-10", amount: 1130 });
    expect(summary.financingTotal).toBe(-72020);
  });

  it("finds a loan only where both statement columns say so, for the same business", () => {
    const rows = [row({}), proceeds, repayment(980.72), repayment(988.34), row({ amount: -40, transactionType: "refund", sourceType: "זיכוי" })];
    expect(findCardLoans(rows)).toEqual({ proceeds: [1], repayments: [2, 3], amount: 60000 });
  });

  it("leaves a shop refund, an instalment purchase, a lone loan credit and revolving credit as they are", () => {
    const shopRefund = row({ amount: -60000, transactionType: "refund", sourceType: "זיכוי", sourceNote: "זיכוי" });
    const instalments = row({ amount: 300, paymentCount: 12, installmentNumber: 2, sourceType: "תשלומים", sourceNote: "תשלום 2 מתוך 12" });
    const revolving = row({ businessName: "אשראי מתגלגל", amount: 14000, transactionType: "financing", sourceType: "רכישה בקרדיט", sourceNote: "עסקה ב-1 תשלומי קרדיט" });
    expect(findCardLoans([shopRefund, instalments, revolving])).toEqual({ proceeds: [], repayments: [], amount: 0 });
    expect(findCardLoans([proceeds, revolving])).toEqual({ proceeds: [], repayments: [], amount: 0 });
  });

  it("reclassifies only after she chose financing; otherwise every row keeps its type", () => {
    const rows = [row({}), proceeds, repayment(980.72)];
    expect(applyCardLoanAnswer(rows, "financing").map((r) => r.transactionType)).toEqual(["regular", "loan_proceeds", "loan_repayment"]);
    expect(applyCardLoanAnswer(rows, "spending").map((r) => r.transactionType)).toEqual(["regular", "refund", "credit"]);
    expect(applyCardLoanAnswer(rows, undefined).map((r) => r.transactionType)).toEqual(["regular", "refund", "credit"]);
  });

  it("the correction plan touches only the named user's flagged rows, and a second plan finds nothing", () => {
    const stored = [
      { id: 10, userId: 43765, rowNumber: 1, transactionType: "regular" },
      { id: 11, userId: 43765, rowNumber: 2, transactionType: "refund" },
      { id: 12, userId: 43765, rowNumber: 3, transactionType: "credit" },
      { id: 13, userId: 6639, rowNumber: 3, transactionType: "credit" },
    ];
    const loans = findCardLoans([row({}), proceeds, repayment(980.72)]);
    const plan = planCardLoanChanges(43765, stored, loans);
    expect(plan).toEqual([{ id: 11, from: "refund", to: "loan_proceeds" }, { id: 12, from: "credit", to: "loan_repayment" }]);
    const applied = stored.map((s) => ({ ...s, transactionType: plan.find((p) => p.id === s.id)?.to ?? s.transactionType }));
    expect(planCardLoanChanges(43765, applied, loans)).toEqual([]);
  });
});

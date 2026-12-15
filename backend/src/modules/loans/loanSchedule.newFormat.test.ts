import { describe, expect, it } from "vitest";
import { parseLoanSchedule } from "./loanSchedule.parser";
import { carLoanFile, PAYMENTS, type Payment } from "../../testing/loanScheduleFixture";

const variant = (index: number, change: Partial<Record<number, number | "">>): Payment[] =>
  PAYMENTS.map((p, i) => {
    if (i !== index) return p;
    const next = [...p] as (number | string | undefined)[];
    for (const [k, v] of Object.entries(change)) next[Number(k)] = v; // also sets the optional fee at index 6
    return next as Payment;
  });

describe("the newer amortization export (תשלום שוטף · תשלום קרן · יתרת קרן חדשה)", () => {
  it("reads every payment with its own amount and sheet row, proves the blank final balance is zero, and skips the summary", () => {
    const s = parseLoanSchedule(carLoanFile());
    expect(s.rows.map((r) => [r.paymentNumber, r.paymentDate, r.total, r.principal, r.interest, r.balanceAfter, r.sourceRow])).toEqual([
      [1, "2026-11-20", 250, 240, 10, 760, 6], [2, "2026-12-20", 240, 232.4, 7.6, 527.6, 7],
      [3, "2027-01-20", 265.28, 260, 5.28, 267.6, 8], [4, "2027-02-20", 270.28, 267.6, 2.68, 0, 9],
    ]);
    expect(s.rows.map((r) => r.balanceDerived ?? false)).toEqual([false, false, false, true]);
    expect(s).toMatchObject({ currentBalance: 1000, remainingInterest: 25.56, annualInterestRate: 12, annualInterestRateSource: "printed",
      exportedAt: "2026-12-03", accountNumber: "12-345-678901", loanNumber: null, paymentsMade: 0, totalPayments: 4, expectedEndDate: "2027-02-20" });
    expect(s.checks).toMatchObject({ principalSumMatchesBalance: true, summaryRowMatches: true });
  });

  it("rejects a schedule whose figures do not hold together, or that carries charges it cannot store", () => {
    const reject = (payments: Payment[], why: RegExp, summary?: [number, number, number]) => expect(() => parseLoanSchedule(carLoanFile(payments, summary))).toThrow(why);
    reject(variant(1, { 5: "" }), /יתרה/); // a blank balance before the last payment
    reject(PAYMENTS, /סיכום/, [1025.56, 999, 25.56]); // the summary row disagrees with the payments
    reject(variant(2, { 2: 270.28, 6: 5 }), /דמי גביה/); // a collection fee is not silently dropped
    reject(variant(1, { 2: 241 }), /תשלום שוטף/); // total ≠ principal + interest
    reject(variant(2, { 0: 5 }), /מספר/); // a gap in the payment numbers
    reject(variant(3, { 3: 267, 2: 269.68 }), /יתרה|היתרה/); // the blank final balance is not proven zero
  });
});

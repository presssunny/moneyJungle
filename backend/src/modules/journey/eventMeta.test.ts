import { describe, expect, it } from "vitest";
import { decisionOriginOf, eventMeta } from "./eventMeta";

describe("commitment event meta (read-only pass-through of the obligations event)", () => {
  it("names the card bill source by the basis obligations gave it, and who decided", () => {
    expect(eventMeta({ kind: "credit", basis: "schedule", certainty: "verified" })).toEqual({ certainty: "verified", source: "statement" });
    expect(eventMeta({ kind: "credit", basis: "stated", certainty: "user_reported" })).toEqual({ certainty: "user_reported", source: "fixed_terms" });
    expect(eventMeta({ kind: "credit", basis: "schedule", certainty: "estimated" })).toEqual({ certainty: "estimated", source: "card_rows" });
    expect(eventMeta({ kind: "loan", basis: "schedule", certainty: "verified" })).toEqual({ certainty: "verified", source: "loan_schedule" });
    expect(decisionOriginOf({ decision: "paid", bankTransactionId: 7, history: [{ at: "x", before: null, after: { decision: "paid", note: "n", bankTransactionId: 7 } }] })).toBe("auto");
    expect(decisionOriginOf({ decision: "paid", bankTransactionId: 7, history: [{ at: "x", before: null, after: { key: "k", fingerprint: "f", decision: "paid", note: "n" } }] })).toBe("user");
  });
});

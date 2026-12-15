import { describe, expect, it } from "vitest";
import { parseCreditFile } from "./creditParser.service";
import { multiCardFile } from "../../testing/multiCardFixture";

describe("a statement covering several cards", () => {
  it("keeps each row's own card, as printed, and never reads the digital-wallet id as the card", () => {
    const rows = parseCreditFile(multiCardFile());
    expect(rows.map((r) => [r.businessName, r.cardLabel, r.cardLastFour])).toEqual([
      ["סופר", "מאסטרקארד 7894", "7894"], ["דלק", "מאסטרקארד 7894", "7894"], ["ביטוח", "ויזה 2349", "2349"],
    ]);
  });
});

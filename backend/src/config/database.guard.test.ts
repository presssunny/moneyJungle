import { describe, expect, it } from "vitest";
import { assertTestDatabase } from "./database";

const SECRET = "s3cr3t-pw";
const url = (db: string) => `mysql://finance:${SECRET}@127.0.0.1:3307/${db}`;
const dev = { nodeEnv: "development", vitest: undefined };
const test = { nodeEnv: "test", vitest: undefined };
const devUnderVitest = { nodeEnv: "development", vitest: "true" };

describe("assertTestDatabase", () => {
  it("lets a non-test run use any database and a test run use only a _test database", () => {
    expect(() => assertTestDatabase(dev, url("finance_planner"))).not.toThrow();
    expect(() => assertTestDatabase(test, url("finance_planner_test"))).not.toThrow();
  });

  it("refuses a real database under NODE_ENV=test or VITEST, naming the rule but never the password", () => {
    const refused: Array<[Parameters<typeof assertTestDatabase>[0], string, RegExp]> = [
      [test, url("finance_planner"), /_test/],
      [devUnderVitest, url("finance_planner"), /_test/],
      [test, `mysql://finance:${SECRET}@[bad`, /כתובת תקינה/],
    ];
    for (const [ctx, candidate, rule] of refused) {
      let caught: unknown;
      try { assertTestDatabase(ctx, candidate); } catch (err) { caught = err; }
      expect(caught).toBeInstanceOf(Error);
      expect((caught as Error).message).toMatch(rule);
      expect(JSON.stringify({ ...(caught as object), message: (caught as Error).message })).not.toContain(SECRET);
    }
  });
});

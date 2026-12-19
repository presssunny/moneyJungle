import { describe, expect, it } from "vitest";
import { assertTestDatabaseUrl, isIsolatedCi } from "./testDbGuard";

const SECRET = "s3cr3t-pw";
const app = { appDatabaseName: "finance_planner", appUser: "finance" };
const local = { ...app, isCi: false };
const ci = { isCi: true };
const ciVars = { CI: "true", GITHUB_ACTIONS: "true" };
const url = (userHost: string, db: string) => `mysql://${userHost.replace("@", `:${SECRET}@`)}/${db}`;

describe("assertTestDatabaseUrl", () => {
  it("accepts the dedicated local test user and the CI service database", () => {
    expect(() => assertTestDatabaseUrl(url("finance_test@127.0.0.1:3307", "finance_planner_test"), local)).not.toThrow();
    expect(() => assertTestDatabaseUrl(url("root@127.0.0.1:3306", "finance_planner_test"), ci)).not.toThrow();
    expect(isIsolatedCi(false, ciVars)).toBe(true);
  });

  it("refuses anything that could reach the real database, naming the rule but never the password", () => {
    const refused: Array<[string | undefined, Parameters<typeof assertTestDatabaseUrl>[1], RegExp]> = [
      [undefined, local, /לא הוגדר/],
      [`mysql://finance_test:${SECRET}@[bad`, local, /אינו כתובת תקינה/],
      [url("finance_test@127.0.0.1:3307", "finance_planner"), local, /_test/],
      [url("finance@127.0.0.1:3307", "finance_planner_test"), local, /משתמש של האפליקציה/],
      [url("root@127.0.0.1:3307", "finance_planner_test"), local, /root/],
      [url("finance_test@db.example.com:3307", "finance_planner_test"), local, /127\.0\.0\.1/],
      [url("finance_test@10.0.0.5:3306", "finance_planner_test"), ci, /127\.0\.0\.1/],
      [url("finance_test@127.0.0.1:3307", "finance_planner_test"), { appDatabaseName: "finance_planner_test", isCi: false }, /זהה למסד/],
    ];
    for (const [candidate, ctx, rule] of refused) {
      let caught: unknown;
      try { assertTestDatabaseUrl(candidate, ctx); } catch (err) { caught = err; }
      expect(caught).toBeInstanceOf(Error);
      expect((caught as Error).message).toMatch(rule);
      expect(JSON.stringify({ ...(caught as object), message: (caught as Error).message })).not.toContain(SECRET);
    }
    // CI variables exported on a machine that has the app's .env: not a throwaway runner.
    expect(() => isIsolatedCi(true, ciVars)).toThrow(/אינה סביבת CI מבודדת/);
  });
});

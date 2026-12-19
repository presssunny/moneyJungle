/**
 * Refuses to let the test suite touch anything but a dedicated, local `_test` database.
 * Errors name the broken rule only — never the URL, user or password, since vitest prints
 * thrown errors (and their properties) verbatim. See docs/testing.md.
 */
import fs from "fs";
import dotenv from "dotenv";

export interface TestDbContext {
  appDatabaseName?: string;
  appUser?: string;
  isCi: boolean;
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost"]);
const PREFIX = "Test DB Guard:";


interface DbUrlParts {
  protocol: string;
  host: string;
  user: string;
  database: string;
}

function parseDbUrl(url: string): DbUrlParts | null {
  try {
    // new URL's TypeError carries the raw input on `.input`, so it must never escape.
    const parsed = new URL(url);
    return {
      protocol: parsed.protocol,
      host: parsed.hostname.toLowerCase(),
      user: decodeURIComponent(parsed.username),
      database: decodeURIComponent(parsed.pathname.replace(/^\//, "")),
    };
  } catch {
    return null;
  }
}

function fail(rule: string): never {
  throw new Error(`${PREFIX} ${rule}`);
}

// GitHub sets both on its throwaway runners, which never have the app's .env. Both set
// next to a .env means someone exported them locally: refuse rather than waive any rule.
export function isIsolatedCi(appEnvExists: boolean, env: NodeJS.ProcessEnv = process.env): boolean {
  const ciVarsSet = env.CI === "true" && env.GITHUB_ACTIONS === "true";
  if (ciVarsSet && appEnvExists) fail("הוגדרו משתני CI אבל קיים backend/.env — זו אינה סביבת CI מבודדת.");
  return ciVarsSet;
}

export function assertTestDatabaseUrl(url: string | undefined, ctx: TestDbContext): asserts url is string {
  if (!url) fail("DATABASE_URL לבדיקות לא הוגדר (מקומית: backend/.env.test, ב־CI: env של ה־job).");
  const parts = parseDbUrl(url);
  if (!parts) fail("DATABASE_URL לבדיקות אינו כתובת תקינה.");
  if (parts.protocol !== "mysql:" && parts.protocol !== "mariadb:") fail("הפרוטוקול חייב להיות mysql או mariadb.");
  if (!LOOPBACK_HOSTS.has(parts.host)) fail("מסד הבדיקות חייב לרוץ על 127.0.0.1 או localhost.");
  const database = parts.database.toLowerCase();
  if (!database.endsWith("_test")) fail("שם המסד חייב להסתיים ב־_test.");
  if (ctx.appDatabaseName && database === ctx.appDatabaseName.toLowerCase()) fail("מסד הבדיקות זהה למסד של האפליקציה.");
  if (!parts.user) fail("חסר משתמש ב־DATABASE_URL לבדיקות.");
  if (ctx.appUser && parts.user === ctx.appUser) fail("משתמש הבדיקות זהה למשתמש של האפליקציה — צריך משתמש נפרד עם הרשאות רק למסד _test.");
  if (parts.user === "root" && !ctx.isCi) fail("root אסור מחוץ ל־CI — צריך משתמש בדיקות ייעודי.");
}

/** Database name and user from the app's own .env, so the guard can refuse them. Never the password. */
export function readAppDatabaseIdentity(envFilePath: string): Pick<TestDbContext, "appDatabaseName" | "appUser"> {
  if (!fs.existsSync(envFilePath)) return {};
  const raw = dotenv.parse(fs.readFileSync(envFilePath)).DATABASE_URL;
  const parts = raw ? parseDbUrl(raw) : null;
  if (!parts) return {};
  return { appDatabaseName: parts.database || undefined, appUser: parts.user || undefined };
}

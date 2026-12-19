import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { defineConfig } from "vitest/config";
import { assertTestDatabaseUrl, isIsolatedCi, readAppDatabaseIdentity } from "./src/testing/testDbGuard";

const backendDir = path.dirname(fileURLToPath(import.meta.url));
const appEnvPath = path.join(backendDir, ".env");
const testEnvPath = path.join(backendDir, ".env.test");
const isCi = isIsolatedCi(fs.existsSync(appEnvPath));

// Fail closed: locally only backend/.env.test counts — never a fallback to the app's .env.
function testDatabaseUrl(): string | undefined {
  if (isCi) return process.env.DATABASE_URL;
  if (!fs.existsSync(testEnvPath)) {
    throw new Error("Test DB Guard: חסר backend/.env.test — העתיקי את backend/.env.test.example ומלאי משתמש וסיסמה של מסד הבדיקות (docs/testing.md).");
  }
  return dotenv.parse(fs.readFileSync(testEnvPath)).DATABASE_URL;
}

const DATABASE_URL = testDatabaseUrl();
assertTestDatabaseUrl(DATABASE_URL, { ...readAppDatabaseIdentity(appEnvPath), isCi });

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    // Forked into the worker's process.env before any module loads (children inherit it).
    // `dotenv/config` never overrides DATABASE_URL, and DOTENV_CONFIG_PATH keeps it off the
    // app's .env everywhere: in CI .env.test is absent and dotenv just loads nothing.
    env: { DATABASE_URL, NODE_ENV: "test", DOTENV_CONFIG_PATH: testEnvPath },
    setupFiles: ["src/testing/testDbGuard.setup.ts"],
    // Parsing a real statement reads a file from disk and walks every row.
    testTimeout: 30_000,
    // The golden suites read the same fixtures; sequential keeps output readable.
    fileParallelism: false,
  },
});

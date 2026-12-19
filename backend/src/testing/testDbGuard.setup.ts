// Second check inside every worker: vitest.config.mts already guarded the URL it passed in,
// but this catches a worker started some other way (e.g. a config that skipped the guard).
import fs from "fs";
import path from "path";
import { assertTestDatabaseUrl, isIsolatedCi, readAppDatabaseIdentity } from "./testDbGuard";

const appEnvPath = path.resolve(__dirname, "../../.env");
assertTestDatabaseUrl(process.env.DATABASE_URL, {
  ...readAppDatabaseIdentity(appEnvPath),
  isCi: isIsolatedCi(fs.existsSync(appEnvPath)),
});

import app from "./app";
import { env } from "./config/env";
import { prisma } from "./config/database";
import { connectionSync } from "./modules/connections/connectionSync.service";
import { createShutdown, installFatalHandlers } from "./lifecycle";
import { logError } from "./utils/safeLog";

const server = app.listen(env.PORT, env.HOST, () => {
  console.log(`API running on http://localhost:${env.PORT}`);
  connectionSync.failInterrupted().catch((error: unknown) => logError("[סנכרון] ניקוי סנכרונים שנקטעו נכשל", error));
});

// Drain, then close, then disconnect — bounded by SHUTDOWN_TIMEOUT_MS (65 s: longer than a financial transaction), with
// an absolute deadline below systemd's TimeoutStopSec.
const shutdown = createShutdown({ server, disconnect: () => prisma.$disconnect(), timeoutMs: env.SHUTDOWN_TIMEOUT_MS, exit: (code) => process.exit(code) });
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
// A crash is logged without values, stops new requests at once and ends with 1 after a short bounded cleanup (systemd
// restarts it); open transactions roll back in the database.
installFatalHandlers(shutdown, (scope, err) => logError(scope, err));

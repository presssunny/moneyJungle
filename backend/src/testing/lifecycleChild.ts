/**
 * An isolated process for the shutdown tests (M9.2): the real lifecycle module on its own tiny server — no database, no
 * application routes — so real signals can be sent without touching the running API or MariaDB.
 */
import express from "express";
import { createShutdown, drainMiddleware, installFatalHandlers, lifecycle, readiness, readyHandler } from "../lifecycle";
import { logError } from "../utils/safeLog";

const app = express();
app.use(drainMiddleware);
readiness.configure(() => Promise.resolve(), 500);
app.get("/ready", readyHandler);
app.get("/health", (_req, res) => { res.json({ ok: true }); });
app.get("/slow", (_req, res) => { setTimeout(() => { console.log("SLOW-DONE"); res.json({ ok: true }); }, 1500); });
app.get("/hang", () => { /* never answers: the forced-timeout case */ });
// An error thrown outside any request handler: the process must stop serving and exit 1.
app.get("/crash", (_req, res) => { res.json({ ok: true }); setImmediate(() => { throw new Error("boom קפה סודי 4321.50"); }); });
const server = app.listen(0, "127.0.0.1", () => console.log(`PORT ${(server.address() as { port: number }).port}`));
const hangDisconnect = process.env.CHILD_DISCONNECT === "hang";
const shutdown = createShutdown({
  server, timeoutMs: Number(process.env.CHILD_SHUTDOWN_MS ?? 5000),
  disconnectTimeoutMs: Number(process.env.CHILD_DISCONNECT_MS ?? 5000), fatalDrainMs: Number(process.env.CHILD_FATAL_MS ?? 10000),
  disconnect: async () => { console.log(`DISCONNECT active=${lifecycle.activeRequests()}`); if (hangDisconnect) await new Promise(() => undefined); },
  exit: (code) => { console.log(`EXIT ${code}`); process.exit(code); },
});
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
installFatalHandlers(shutdown, (scope, err) => logError(scope, err));

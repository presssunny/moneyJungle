import crypto from "node:crypto";
import type { Server } from "node:http";
import type { RequestHandler, Response } from "express";

/**
 * Process lifecycle (M9.2): readiness, draining and a bounded graceful shutdown.
 * - Shutdown first marks the process as draining: /api/ready answers 503 at once and new changes are refused (503, nothing
 *   written), while requests already running — a financial transaction may take up to 60 s — are allowed to finish.
 * - The HTTP server then closes; only after it has closed (or the bound has passed) is the database disconnected.
 */
let draining = false;
const inFlight = new Set<Response>();
const READ_METHODS = new Set(["GET", "HEAD"]);
/** The only routes answered while draining (the API mounts them at /api; the isolated test server at the root). */
const PROBE_PATHS = new Set(["/api/health", "/api/ready", "/health", "/ready"]);
const SAFE_REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;

export const lifecycle = {
  isDraining: () => draining,
  activeRequests: () => inFlight.size,
  /** Tests only: a fresh process state. */
  resetForTests() { draining = false; inFlight.clear(); },
  startDraining() {
    if (draining) return;
    draining = true;
    // Responses not yet started close their connection when done, so keep-alive clients do not hold the server open.
    for (const res of inFlight) if (!res.headersSent) res.setHeader("Connection", "close");
  },
};

/** A request id for the logs: the proxy's id when it is a plain token, otherwise a fresh UUID. Echoed in X-Request-Id. */
export const requestIdMiddleware: RequestHandler = (req, res, next) => {
  const given = req.get("X-Request-Id");
  req.requestId = given && SAFE_REQUEST_ID.test(given) ? given : crypto.randomUUID();
  res.setHeader("X-Request-Id", req.requestId);
  next();
};

/**
 * Tracks running requests. While draining, every NEW request is refused before any handler runs — reads included,
 * because some GET routes write derived records (auto-verified bills, alerts, classification). Only the liveness and
 * readiness probes still answer. Requests already running are allowed to finish.
 */
export const drainMiddleware: RequestHandler = (req, res, next) => {
  if (draining) {
    res.setHeader("Connection", "close");
    if (!(READ_METHODS.has(req.method) && PROBE_PATHS.has(req.path))) {
      res.status(503).setHeader("Retry-After", "30").json({ error: { message: "השרת מתעדכן — שום דבר לא נשמר. אפשר לנסות שוב בעוד רגע." } });
      return;
    }
  }
  inFlight.add(res);
  const done = () => { inFlight.delete(res); };
  res.on("finish", done);
  res.on("close", done);
  next();
};

/**
 * Readiness: the database answers a trivial query within the bound. Strictly one probe at a time: answering "not
 * ready" after the bound does NOT cancel the query, so a timed-out probe is never replaced while it is still running —
 * later calls wait on it. The probe itself is bounded by the pool's connect and acquire timeouts (config/database.ts),
 * so it settles and the next call starts a fresh one. No error text ever leaves this function.
 */
let probeFn: () => Promise<unknown> = () => Promise.reject(new Error("readiness probe not configured"));
let probeTimeoutMs = 2000;
let pending: Promise<boolean> | null = null;
let probesStarted = 0;
export const readiness = {
  configure(probe: () => Promise<unknown>, timeoutMs: number) { probeFn = probe; probeTimeoutMs = timeoutMs; pending = null; },
  pendingProbe: () => pending !== null,
  probesStarted: () => probesStarted,
  async check(): Promise<boolean> {
    if (draining) return false;
    if (!pending) {
      probesStarted += 1;
      const probe: Promise<boolean> = Promise.resolve().then(probeFn).then(() => true, () => false)
        .finally(() => { if (pending === probe) pending = null; });
      pending = probe;
    }
    const current = pending!;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), probeTimeoutMs); });
    try { return (await Promise.race([current, timeout])) && !draining; }
    finally { clearTimeout(timer); }
  },
};

export const readyHandler: RequestHandler = async (_req, res) => {
  const ready = await readiness.check();
  res.setHeader("Cache-Control", "no-store");
  res.status(ready ? 200 : 503).json({ ready });
};

/** Force-close grace after the drain bound, and the database disconnect bound. */
export const SHUTDOWN_GRACE_MS = 1000;
export const DISCONNECT_TIMEOUT_MS = 5000;
/** After a fatal error running requests get this long at most — the process state is no longer trusted. */
export const FATAL_DRAIN_MS = 10000;
/** The absolute deadline: drain + grace + disconnect + 1 s. Keep it below systemd's TimeoutStopSec (80 s). */
export const shutdownDeadlineMs = (timeoutMs: number) => timeoutMs + SHUTDOWN_GRACE_MS + DISCONNECT_TIMEOUT_MS + 1000;

const bounded = <T>(work: Promise<T>, ms: number) => {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([work.then(() => "done" as const, () => "failed" as const),
    new Promise<"timeout">((resolve) => { timer = setTimeout(() => resolve("timeout"), ms); })]).finally(() => clearTimeout(timer));
};

/**
 * A shutdown that runs once: a repeated signal is noted, not acted on. Drains, waits for the server to close for at most
 * `timeoutMs`, force-closes what is left, disconnects the database last (bounded) and exits — 1 if forced, failed or
 * fatal. An absolute deadline exits(1) even if a step hangs. `fatal` (uncaught error) shortens the drain to
 * FATAL_DRAIN_MS; a fatal error during a running shutdown makes it end with 1.
 */
export function createShutdown({ server, disconnect, timeoutMs, exit, log = (line: string) => console.log(line),
  disconnectTimeoutMs = DISCONNECT_TIMEOUT_MS, fatalDrainMs = FATAL_DRAIN_MS }: {
  server: Server; disconnect: () => Promise<void>; timeoutMs: number; exit: (code: number) => void; log?: (line: string) => void;
  disconnectTimeoutMs?: number; fatalDrainMs?: number;
}) {
  let running: Promise<void> | null = null;
  let fatalSeen = false;
  let exited = false;
  const exitOnce = (code: number) => { if (!exited) { exited = true; exit(code); } };
  return function shutdown(signal: string, { fatal = false }: { fatal?: boolean } = {}): Promise<void> {
    if (fatal) fatalSeen = true;
    if (running) { log(`[כיבוי] ${signal} התקבל שוב — הכיבוי כבר מתבצע`); return running; }
    const drainMs = fatal ? Math.min(timeoutMs, fatalDrainMs) : timeoutMs;
    log(`[כיבוי] ${signal}: מפסיקים לקבל בקשות חדשות, ממתינים ל־${lifecycle.activeRequests()} בקשות פעילות`);
    lifecycle.startDraining();
    const deadline = setTimeout(() => { log("[כיבוי] עבר המועד המוחלט — יציאה מיידית"); exitOnce(1); }, shutdownDeadlineMs(drainMs));
    deadline.unref();
    running = (async () => {
      let code = 0;
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      const outcome = await bounded(closed, drainMs);
      if (outcome === "timeout") {
        code = 1;
        log(`[כיבוי] עבר הזמן המרבי (${drainMs} ms) — ${lifecycle.activeRequests()} בקשות נסגרות בכוח; טרנזקציה פתוחה מתבטלת במסד`);
        server.closeAllConnections();
        await bounded(closed, SHUTDOWN_GRACE_MS);
      }
      const db = await bounded(Promise.resolve().then(disconnect), disconnectTimeoutMs);
      if (db === "done") log("[כיבוי] החיבור למסד נסגר");
      else { code = 1; log(db === "timeout" ? `[כיבוי] סגירת החיבור למסד לא הסתיימה תוך ${disconnectTimeoutMs} ms` : "[כיבוי] סגירת החיבור למסד נכשלה"); }
      if (fatalSeen) code = 1;
      log(`[כיבוי] הושלם (${outcome === "done" ? "כל הבקשות הסתיימו" : "בכוח"})`);
      clearTimeout(deadline);
      exitOnce(code);
    })();
    return running;
  };
}

/**
 * Fatal errors: log allowlisted fields only, stop serving at once (draining refuses every new request) and run the same
 * bounded shutdown, ending with exit code 1. The process never resumes normal work after an uncaught error.
 */
export function installFatalHandlers(shutdown: ReturnType<typeof createShutdown>, logFatal: (scope: string, err: unknown) => void) {
  const onFatal = (scope: string) => (err: unknown) => {
    logFatal(scope, err);
    lifecycle.startDraining();
    void shutdown(scope, { fatal: true });
  };
  process.on("uncaughtException", onFatal("[תהליך] חריגה שלא טופלה"));
  process.on("unhandledRejection", onFatal("[תהליך] הבטחה שנדחתה בלי טיפול"));
}

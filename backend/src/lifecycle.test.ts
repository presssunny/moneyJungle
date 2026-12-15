import { spawn, type ChildProcess } from "node:child_process";
import http from "node:http";
import express from "express";
import request from "supertest";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import app from "./app";
import { prisma, withPoolBounds } from "./config/database";
import { parseEnv } from "./config/env";
import { lifecycle, readiness, requestIdMiddleware, shutdownDeadlineMs } from "./lifecycle";
import { errorMiddleware } from "./middlewares/error.middleware";
import { logError, sanitizeFrame } from "./utils/safeLog";
import { Prisma } from "../generated/prisma/client";

// M9.2: readiness, draining, graceful shutdown, sanitized error logs and production configuration.
const realProbe = () => prisma.$queryRaw`SELECT 1`;
afterEach(() => { lifecycle.resetForTests(); readiness.configure(realProbe, 2000); vi.restoreAllMocks(); });
afterAll(async () => { await prisma.$disconnect(); });

describe("readiness", () => {
 it("is ready when the database answers, without caching", async () => {
  const res = await request(app).get("/api/ready");
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ ready: true });
  expect(res.headers["cache-control"]).toBe("no-store");
  expect((await request(app).get("/api/health")).body).toEqual({ ok: true, service: "monthly-finance-planner" }); // unchanged
 });
 it("is unavailable when the database fails, and never says why", async () => {
  readiness.configure(() => Promise.reject(new Error("Access denied for user dbuser password=hunter2 at 10.0.0.5:3306")), 2000);
  const res = await request(app).get("/api/ready");
  expect(res.status).toBe(503);
  expect(res.body).toEqual({ ready: false });
  expect(res.text).not.toMatch(/denied|hunter2|dbuser|3306/);
 });
 it("answers within its bound when the database hangs, and never piles up probes — not even long after the bound", async () => {
  let calls = 0;
  readiness.configure(() => { calls += 1; return new Promise(() => undefined); }, 100);
  const started = Date.now();
  const answers = await Promise.all([request(app).get("/api/ready"), request(app).get("/api/ready"), request(app).get("/api/ready")]);
  expect(Date.now() - started).toBeLessThan(1500);
  expect(answers.map((r) => r.status)).toEqual([503, 503, 503]);
  await new Promise((r) => setTimeout(r, 1300)); // 13 bounds: the old code started a second probe after 10
  expect((await request(app).get("/api/ready")).status).toBe(503);
  expect(calls).toBe(1); // one hanging probe, shared, never replaced while it runs
  expect(readiness.pendingProbe()).toBe(true);
 });
 it("starts a fresh probe only after the previous one has settled, so readiness recovers", async () => {
  let calls = 0;
  let release: () => void = () => undefined;
  readiness.configure(() => { calls += 1; return calls === 1 ? new Promise<void>((resolve) => { release = resolve; }) : Promise.resolve(); }, 100);
  expect((await request(app).get("/api/ready")).status).toBe(503);
  expect(calls).toBe(1);
  release();
  await new Promise((r) => setTimeout(r, 20));
  expect(readiness.pendingProbe()).toBe(false);
  expect((await request(app).get("/api/ready")).status).toBe(200);
  expect(calls).toBe(2);
 });
 it("bounds every pool connection: connect and acquire timeouts are added to the database URL, explicit ones kept", () => {
  const url = new URL(withPoolBounds("mysql://u:p%40w@127.0.0.1:3307/db", 5000, 10000));
  expect(url.searchParams.get("connectTimeout")).toBe("5000");
  expect(url.searchParams.get("acquireTimeout")).toBe("10000");
  expect(url.password).toBe("p%40w");
  expect(new URL(withPoolBounds("mysql://u:p@h:1/db?acquireTimeout=3000", 5000, 10000)).searchParams.get("acquireTimeout")).toBe("3000");
 });
 it("turns unavailable the moment shutdown begins; every new request — reads included — is refused before anything runs", async () => {
  expect((await request(app).get("/api/ready")).status).toBe(200);
  lifecycle.startDraining();
  expect((await request(app).get("/api/ready")).status).toBe(503);
  expect((await request(app).get("/api/health")).status).toBe(200);
  // GET routes that write derived records (auto-verified bills, alerts, classification) are refused too.
  for (const path of ["/api/journey/commitments", "/api/alerts", "/api/expenses/ledger", "/api/dashboard"]) {
   const res = await request(app).get(path);
   expect(res.status).toBe(503);
   expect(res.body.error.message).toMatch(/שום דבר לא נשמר/);
  }
  expect((await request(app).options("/api/categories")).status).toBe(503);
  for (const [method, path] of [["post", "/api/categories"], ["patch", "/api/expenses/1"], ["delete", "/api/incomes/1"], ["post", "/api/gate/login"]] as const) {
   const res = await request(app)[method](path).send({ amount: 100 });
   expect(res.status).toBe(503);
   expect(res.headers["retry-after"]).toBe("30");
   expect(res.headers.connection).toBe("close");
   expect(res.body.error.message).toMatch(/שום דבר לא נשמר/);
  }
 });
});

describe("request ids", () => {
 it("accepts a plain proxy id, replaces anything else with a fresh UUID", async () => {
  expect((await request(app).get("/api/health").set("X-Request-Id", "0123456789abcdef0123456789abcdef")).headers["x-request-id"]).toBe("0123456789abcdef0123456789abcdef");
  for (const bad of ["bad id<script>", "short", "x".repeat(65), "a/b/c/d/e/f/g/h"]) {
   expect((await request(app).get("/api/health").set("X-Request-Id", bad)).headers["x-request-id"]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  }
 });
});

describe("error logs carry allowlisted fields only", () => {
 const SECRETS = ["4321.50", "98765","קפה סודי", "hunter2", "mj_session", "deadbeefdeadbeefdeadbeefdeadbeef", "user@example.test"];
 const logged = () => { const spy = vi.spyOn(console, "error").mockImplementation(() => undefined); return () => spy.mock.calls.map((c) => c.map(String).join(" ")).join("\n"); };
 it("through the error middleware: no values, parameters, body, cookies or tokens — and the 500 answer is unchanged", async () => {
  const read = logged();
  const mini = express();
  mini.use(requestIdMiddleware);
  mini.use(express.json());
  mini.post("/api/boom/:id", () => { throw new Error("INSERT INTO expenses VALUES (4321.50, 'קפה סודי') -- user@example.test password=hunter2"); });
  mini.use(errorMiddleware);
  const res = await request(mini).post("/api/boom/9").set("Cookie", "mj_session=deadbeefdeadbeefdeadbeefdeadbeef").set("X-Request-Id", "req-12345678").send({ amount: 98765, name: "קפה סודי" });
  expect(res.status).toBe(500);
  expect(res.body.error.message).toBe("שגיאת שרת פנימית"); // the answer is unchanged
  const out = read();
  for (const s of SECRETS) expect(out).not.toContain(s);
  const entry = JSON.parse(out.trim().split("\n").at(-1)!);
  expect(entry).toMatchObject({ level: "error", scope: "Unhandled error", requestId: "req-12345678", method: "POST", route: "/api/boom/:id", errorName: "Error" });
  expect(Object.keys(entry).every((k) => ["level", "scope", "requestId", "method", "route", "userId", "errorName", "errorCode", "message", "frames"].includes(k))).toBe(true);
  expect(entry.message).toBeUndefined();
 });
 it("keeps a Prisma error's class and code but none of its query values", () => {
  const read = logged();
  logError("test", new Prisma.PrismaClientKnownRequestError("Invalid value 4321.50 for field businessName: 'קפה סודי' (user@example.test)", { code: "P2000", clientVersion: "test" }));
  const out = read();
  for (const s of SECRETS) expect(out).not.toContain(s);
  expect(JSON.parse(out)).toMatchObject({ errorName: "PrismaClientKnownRequestError", errorCode: "P2000" });
 });
 it("never keeps an error message, not even a runtime TypeError's", () => {
  const read = logged();
  logError("test", new TypeError("Cannot read 4321.50 of token deadbeefdeadbeefdeadbeefdeadbeef for user@example.test"));
  const out = read();
  for (const s of SECRETS) expect(out).not.toContain(s);
  expect(JSON.parse(out)).toMatchObject({ errorName: "TypeError" });
  expect(JSON.parse(out).message).toBeUndefined();
 });
 it("answers a malformed JSON body with 400 and logs nothing of it", async () => {
  const read = logged();
  const mini = express();
  mini.use(express.json());
  mini.post("/api/x", (_req, res) => { res.json({ ok: true }); });
  mini.use(errorMiddleware);
  const res = await request(mini).post("/api/x").set("Content-Type", "application/json").send('{"businessName":"קפה סודי","amount":4321.50,');
  expect(res.status).toBe(400);
  expect(res.text).not.toMatch(/קפה|4321/);
  const out = read();
  for (const s of SECRETS) expect(out).not.toContain(s);
 });
 it("reduces stack locations to project-relative paths on Linux and Windows", () => {
  expect(sanitizeFrame("    at handler (/home/someone/app/backend/src/modules/x.ts:12:5)")).toBe("at handler (src/modules/x.ts:12:5)");
  expect(sanitizeFrame("    at Layer.handle (C:\\Users\\someone\\app\\backend\\node_modules\\express\\lib\\router\\layer.js:95:5)")).toBe("at Layer.handle (node_modules/express/lib/router/layer.js:95:5)");
  expect(sanitizeFrame("    at file:///opt/moneyjungle/backend/dist/src/server.js:3:1")).toBe("at dist/src/server.js:3:1");
  expect(sanitizeFrame("    at process.processTicksAndRejections (node:internal/process/task_queues:95:5)")).toBe("at process.processTicksAndRejections (node:internal/process/task_queues:95:5)");
  expect(sanitizeFrame("    at secret (/home/someone/private/tool.js:1:1)")).toBe("at secret (<path>)");
  const read = logged();
  const err = new Error("x");
  err.stack = "Error: קפה סודי\n    at f (/home/someone/app/backend/src/a.ts:1:2)\n    at g (D:\\work\\someone\\backend\\src\\b.ts:3:4)";
  logError("test", err);
  const out = read();
  expect(out).not.toMatch(/home|someone|D:|קפה/);
  expect(JSON.parse(out).frames).toEqual(["at f (src/a.ts:1:2)", "at g (src/b.ts:3:4)"]);
 });
});

describe("production configuration", () => {
 const prod = { NODE_ENV: "production", PUBLIC_ORIGIN: "https://finance.example.test", TRUST_PROXY: "loopback", HOST: "127.0.0.1",
  DATABASE_URL: "mysql://moneyjungle:s3cr3t%40pw@127.0.0.1:3306/moneyjungle", DOCUMENT_STORAGE_DIR: "/var/lib/moneyjungle/documents" };
 const fails = (over: Record<string, string>) => { const r = parseEnv({ ...prod, ...over }); expect(r.success).toBe(false); return JSON.stringify(r.error!.issues); };
 it("accepts a safe production setup and the default bounds", () => {
  const r = parseEnv(prod);
  expect(r.success).toBe(true);
  expect(r.data).toMatchObject({ SHUTDOWN_TIMEOUT_MS: 65000, READY_TIMEOUT_MS: 2000 });
 });
 it("refuses root, a public listener, a relative storage path and unsafe bounds — without echoing the secret", () => {
  const overrides: Record<string, string>[] = [{ DATABASE_URL: "mysql://root:s3cr3t%40pw@127.0.0.1:3306/moneyjungle" }, { DATABASE_URL: "mysql://ROOT:s3cr3t%40pw@db/moneyjungle" },
   { DATABASE_URL: "mysql://127.0.0.1:3306/moneyjungle" }, { DATABASE_URL: "not a url s3cr3t" }, { HOST: "0.0.0.0" },
   { DOCUMENT_STORAGE_DIR: "storage/documents" }, { SHUTDOWN_TIMEOUT_MS: "1000" }, { SHUTDOWN_TIMEOUT_MS: "120000" }, { READY_TIMEOUT_MS: "60000" },
   { DB_ACQUIRE_TIMEOUT_MS: "0" }, { DB_CONNECT_TIMEOUT_MS: "600000" }];
  for (const over of overrides) {
   expect(fails(over)).not.toMatch(/s3cr3t/);
  }
 });
 it("keeps the absolute shutdown deadline below systemd's TimeoutStopSec (80 s) for every allowed bound", () => {
  expect(shutdownDeadlineMs(72000)).toBeLessThan(80000);
  expect(parseEnv({ ...prod, SHUTDOWN_TIMEOUT_MS: "72001" }).success).toBe(false);
 });
 it("leaves development as it was", () => {
  expect(parseEnv({ NODE_ENV: "development", DATABASE_URL: "mysql://root:x@localhost:3307/dev", HOST: "0.0.0.0" }).success).toBe(true);
 });
});

describe("graceful shutdown, in an isolated process", () => {
 const children: ChildProcess[] = [];
 afterAll(() => { for (const c of children) if (c.exitCode === null) c.kill("SIGKILL"); });
 function start(env: Record<string, string> = {}) {
  const child = spawn(process.execPath, ["-r", "ts-node/register/transpile-only", "src/testing/lifecycleChild.ts"], { cwd: process.cwd(), env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  children.push(child);
  let out = "";
  child.stdout!.on("data", (d) => { out += String(d); });
  child.stderr!.on("data", (d) => { out += String(d); });
  const port = new Promise<number>((resolve, reject) => {
   const t = setInterval(() => { const m = out.match(/PORT (\d+)/); if (m) { clearInterval(t); resolve(Number(m[1])); } }, 20);
   child.on("exit", () => { clearInterval(t); reject(new Error(`child exited early: ${out}`)); });
  });
  const exited = new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));
  return { child, port, exited, output: () => out };
 }
 const get = (port: number, path: string) => new Promise<{ status: number; body: string }>((resolve, reject) => {
  http.get({ host: "127.0.0.1", port, path, agent: false }, (res) => { let b = ""; res.on("data", (d) => { b += d; }); res.on("end", () => resolve({ status: res.statusCode ?? 0, body: b })); }).on("error", reject);
 });

 it("lets the running request finish, runs once on repeated signals, refuses new connections and disconnects last", async () => {
  const { child, port, exited, output } = start();
  const p = await port;
  const slow = get(p, "/slow");
  await new Promise((r) => setTimeout(r, 200));
  child.kill("SIGTERM");
  await new Promise((r) => setTimeout(r, 100));
  child.kill("SIGINT");
  child.kill("SIGTERM");
  await expect(get(p, "/ready")).rejects.toThrow(); // the listener is closed: no new connections
  expect(await slow).toEqual({ status: 200, body: JSON.stringify({ ok: true }) });
  expect(await exited).toBe(0);
  const out = output();
  expect(out.indexOf("SLOW-DONE")).toBeGreaterThan(-1);
  expect(out.indexOf("DISCONNECT active=0")).toBeGreaterThan(out.indexOf("SLOW-DONE")); // database last
  expect(out.match(/התקבל שוב/g)).toHaveLength(2);
  expect(out.match(/\[כיבוי\] הושלם/g)).toHaveLength(1);
  expect(out).toContain("כל הבקשות הסתיימו");
 }, 20000);

 it("forces the close after the bound when a request never ends, then still disconnects and exits with 1", async () => {
  const { child, port, exited, output } = start({ CHILD_SHUTDOWN_MS: "800" });
  const p = await port;
  const hang = get(p, "/hang").catch((e: Error) => e);
  await new Promise((r) => setTimeout(r, 200));
  const t0 = Date.now();
  child.kill("SIGTERM");
  expect(await exited).toBe(1);
  expect(Date.now() - t0).toBeLessThan(4000);
  expect(await hang).toBeInstanceOf(Error); // the hanging connection was closed, not left open
  const out = output();
  expect(out).toContain("עבר הזמן המרבי");
  expect(out.indexOf("DISCONNECT")).toBeGreaterThan(out.indexOf("עבר הזמן המרבי"));
  expect(out).toContain("בכוח");
 }, 20000);

 it("bounds a database disconnect that never returns, and exits with 1", async () => {
  const { child, port, exited, output } = start({ CHILD_DISCONNECT: "hang", CHILD_DISCONNECT_MS: "500" });
  await port;
  const t0 = Date.now();
  child.kill("SIGTERM");
  expect(await exited).toBe(1);
  expect(Date.now() - t0).toBeLessThan(4000);
  expect(output()).toContain("סגירת החיבור למסד לא הסתיימה");
 }, 20000);

 it("on an uncaught error: stops serving at once, lets the running request finish, cleans up and exits 1 — logging no values", async () => {
  const { port, exited, output } = start();
  const p = await port;
  const slow = get(p, "/slow");
  await new Promise((r) => setTimeout(r, 200));
  expect((await get(p, "/crash")).status).toBe(200); // the error is thrown just after this answer
  await new Promise((r) => setTimeout(r, 200));
  await expect(get(p, "/health")).rejects.toThrow(); // no new connections after the fatal error
  expect(await slow).toEqual({ status: 200, body: JSON.stringify({ ok: true }) });
  expect(await exited).toBe(1);
  const out = output();
  expect(out.indexOf("DISCONNECT")).toBeGreaterThan(out.indexOf("SLOW-DONE"));
  expect(out).toContain("EXIT 1");
  expect(out).toContain('"errorName":"Error"');
  expect(out).not.toMatch(/קפה סודי|4321\.50|boom|\/home\/|\/mnt\//);
 }, 20000);
});

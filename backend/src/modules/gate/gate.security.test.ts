import crypto from "crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import app from "../../app";
import { prisma } from "../../config/database";
import { env, parseEnv } from "../../config/env";
import { ApiError } from "../../utils/ApiError";
import { crmService } from "../crm/crm.service";
import { gateService } from "./gate.service";
import { csrfForSession, sessionCookieName } from "./sessionCookie";

let userId: number;
let cookie: string;
let csrf: string;
const email = `cookie-test-${crypto.randomUUID()}@example.test`;
const origin = "http://localhost:5173";

beforeAll(async () => {
  const salt = crypto.randomBytes(16);
  const key = await new Promise<Buffer>((resolve, reject) => crypto.scrypt("test-password", salt, 64, (err, value) => err ? reject(err) : resolve(value)));
  const user = await prisma.user.create({ data: { name: "__test_cookie", email, passwordHash: `${salt.toString("hex")}:${key.toString("hex")}` } });
  userId = user.id;
});
afterAll(async () => {
  if (userId) await prisma.user.delete({ where: { id: userId } });
  await prisma.$disconnect();
});

async function session(overrides: { expiresAt?: Date; lastSeenAt?: Date } = {}) {
  const token = crypto.randomBytes(32).toString("hex");
  await prisma.gateSession.create({ data: { userId, tokenHash: crypto.createHash("sha256").update(token).digest("hex"), expiresAt: new Date(Date.now() + 600000), ...overrides } });
  return { cookie: `${sessionCookieName}=${token}`, csrf: csrfForSession(token) };
}

describe("cookie session security", () => {
  it("logs in with HttpOnly cookie, exposes no credential, and upgrades the legacy password", async () => {
    const response = await request(app).post("/api/gate/login").set("Origin", origin).send({ email, password: "test-password" });
    expect(response.status).toBe(200);
    expect(response.body.token).toBeUndefined();
    expect(response.body.csrfToken).toMatch(/^[a-f0-9]{64}$/);
    const cookies = response.headers["set-cookie"] as unknown as string[];
    expect(cookies[0]).toContain("HttpOnly");
    expect(cookies[0]).toContain("SameSite=Lax");
    cookie = cookies[0].split(";")[0]; csrf = response.body.csrfToken as string;
    expect(response.headers["cache-control"]).toBe("no-store");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).passwordHash).toMatch(/^scrypt\$131072/);
  });
  it("bootstraps the session but requires CSRF even for legacy reads that refresh records", async () => {
    expect((await request(app).get("/api/gate/session").set("Cookie", cookie)).status).toBe(200);
    expect((await request(app).get("/api/credit/wallet").set("Cookie", cookie)).status).toBe(403);
    expect((await request(app).get("/api/credit/wallet").set("Cookie", cookie).set("X-CSRF-Token", csrf)).status).toBe(200);
  });
  it("rejects foreign origins, missing origins and CSRF from a different session", async () => {
    const other = await session();
    expect((await request(app).post("/api/gate/logout").set("Cookie", cookie).set("X-CSRF-Token", csrf).set("Origin", "https://evil.example")).status).toBe(403);
    expect((await request(app).post("/api/gate/logout").set("Cookie", cookie).set("X-CSRF-Token", csrf)).status).toBe(403);
    expect((await request(app).post("/api/gate/logout").set("Cookie", cookie).set("X-CSRF-Token", other.csrf).set("Origin", origin)).status).toBe(403);
  });
  it("rejects a valid old bearer credential rather than accepting localStorage authentication", async () => {
    expect((await request(app).get("/api/gate/session").set("Authorization", `Bearer ${cookie.split("=")[1]}`)).status).toBe(401);
  });
  it("rejects idle, expired and disabled sessions", async () => {
    const idle = await session({ lastSeenAt: new Date(Date.now() - (env.SESSION_IDLE_MINUTES + 1) * 60000) });
    const expired = await session({ expiresAt: new Date(Date.now() - 1000) });
    expect((await request(app).get("/api/gate/session").set("Cookie", idle.cookie)).status).toBe(401);
    expect((await request(app).get("/api/gate/session").set("Cookie", expired.cookie)).status).toBe(401);
    await prisma.user.update({ where: { id: userId }, data: { status: "inactive" } });
    expect((await request(app).get("/api/gate/session").set("Cookie", cookie)).status).toBe(401);
    await prisma.user.update({ where: { id: userId }, data: { status: "active" } });
  });
  it("logs out server-side, clears the cookie and rejects replay", async () => {
    const response = await request(app).post("/api/gate/logout").set("Origin", origin).set("Cookie", cookie).set("X-CSRF-Token", csrf);
    expect(response.status).toBe(200);
    expect(String(response.headers["set-cookie"])).toContain("Expires=Thu, 01 Jan 1970");
    expect((await request(app).get("/api/gate/session").set("Cookie", cookie)).status).toBe(401);
  });
  it("delays an unknown email exactly like a real account", async () => {
    const attempts = async (address: string) => {
      const seen: Array<{ status: number; retryAfter?: number }> = [];
      for (let i = 0; i < 6; i++) {
        try { await gateService.login(address, "wrong-password"); seen.push({ status: 200 }); }
        catch (error) { seen.push(error instanceof ApiError ? { status: error.statusCode, retryAfter: error.retryAfterSeconds } : { status: 500 }); }
      }
      return seen;
    };
    const real = await attempts(email);
    const missing = await attempts(`missing-${crypto.randomUUID()}@example.test`);
    expect(real.map((s) => s.status)).toEqual([401, 401, 401, 401, 401, 429]);
    expect(missing.map((s) => s.status)).toEqual(real.map((s) => s.status));
    for (const blocked of [real[5], missing[5]]) {
      expect(blocked.retryAfter).toBeGreaterThanOrEqual(29);
      expect(blocked.retryAfter).toBeLessThanOrEqual(30);
    }
  });
  it("requires TRUST_PROXY=loopback in production and refuses a password over 255 characters", async () => {
    const prod = { NODE_ENV: "production", PUBLIC_ORIGIN: "https://finance.example.test", TRUST_PROXY: "loopback", HOST: "127.0.0.1",
      DATABASE_URL: "mysql://moneyjungle:pw@127.0.0.1:3306/moneyjungle", DOCUMENT_STORAGE_DIR: "/var/lib/moneyjungle/documents" };
    expect(parseEnv(prod).success).toBe(true);
    const direct = parseEnv({ ...prod, TRUST_PROXY: "false" });
    expect(direct.success).toBe(false);
    expect(JSON.stringify(direct.error!.issues)).toContain("TRUST_PROXY");
    const response = await request(app).post("/api/gate/login").set("Origin", origin).send({ email: `long-${crypto.randomUUID()}@example.test`, password: "a".repeat(256) });
    expect(response.status).toBe(400);
    const accented = await request(app).post("/api/gate/login").set("Origin", origin).send({ email: "dána@x.test", password: "wrong-password" });
    expect(accented.status).toBe(400);
  });
  it("revokes every session of a user whose password an admin resets, and only then", async () => {
    const old = await session();
    await crmService.updateCustomer(userId, { name: "__test_cookie" }, -1);
    expect((await request(app).get("/api/gate/session").set("Cookie", old.cookie)).status).toBe(200);
    await crmService.updateCustomer(userId, { password: "reset-password-123" }, -1);
    expect((await request(app).get("/api/gate/session").set("Cookie", old.cookie)).status).toBe(401);
    expect(await prisma.gateSession.count({ where: { userId } })).toBe(0);
  });
});

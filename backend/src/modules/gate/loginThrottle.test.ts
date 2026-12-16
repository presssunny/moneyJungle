import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { errorMiddleware } from "../../middlewares/error.middleware";
import { rateLimit } from "../../middlewares/rateLimit.middleware";
import { ApiError } from "../../utils/ApiError";
import { createLoginThrottle } from "./loginThrottle";

function clock(start = 1_000_000) {
  let time = start;
  return { now: () => time, advance: (ms: number) => { time += ms; } };
}

async function outcome(attempt: Promise<unknown>): Promise<{ status: number; retryAfter?: number }> {
  try {
    return { status: (await attempt) === null ? 401 : 200 };
  } catch (error) {
    if (error instanceof ApiError) return { status: error.statusCode, retryAfter: error.retryAfterSeconds };
    throw error;
  }
}

function counter() {
  const state = { calls: 0 };
  return { state, fail: () => { state.calls += 1; return Promise.resolve(null); } };
}

describe("per-account login delay", () => {
  it("lets four failures through and makes the attempt after the fifth wait 30 s without verifying", async () => {
    const time = clock();
    const throttle = createLoginThrottle({ now: time.now });
    const { state, fail } = counter();
    for (let i = 0; i < 5; i++) expect(await outcome(throttle.guard("a@x.test", fail))).toEqual({ status: 401 });
    expect(await outcome(throttle.guard("a@x.test", fail))).toEqual({ status: 429, retryAfter: 30 });
    time.advance(29_500);
    expect(await outcome(throttle.guard("a@x.test", fail))).toEqual({ status: 429, retryAfter: 1 });
    expect(state.calls).toBe(5);
    const busy = () => Promise.reject(new Error("scrypt busy"));
    for (let i = 0; i < 6; i++) await expect(throttle.guard("busy@x.test", busy)).rejects.toThrow("scrypt busy");
    for (let i = 0; i < 5; i++) expect(await outcome(throttle.guard("busy@x.test", fail))).toEqual({ status: 401 });
  });

  it("doubles the delay up to 900 s and forgets the account 24 h after its last failure", async () => {
    const time = clock();
    const throttle = createLoginThrottle({ now: time.now });
    const { fail } = counter();
    for (let i = 0; i < 4; i++) await throttle.guard("b@x.test", fail);
    const delays: number[] = [];
    for (let i = 0; i < 7; i++) {
      expect((await outcome(throttle.guard("b@x.test", fail))).status).toBe(401);
      const blocked = await outcome(throttle.guard("b@x.test", fail));
      delays.push(blocked.retryAfter ?? 0);
      time.advance((blocked.retryAfter ?? 0) * 1000);
    }
    expect(delays).toEqual([30, 60, 120, 240, 480, 900, 900]);
    time.advance(24 * 60 * 60 * 1000);
    for (let i = 0; i < 5; i++) expect((await outcome(throttle.guard("b@x.test", fail))).status).toBe(401);
  });

  it("resets the count after a successful login", async () => {
    const throttle = createLoginThrottle({ now: clock().now });
    const { fail } = counter();
    for (let i = 0; i < 4; i++) await throttle.guard("c@x.test", fail);
    expect(await outcome(throttle.guard("c@x.test", () => Promise.resolve({ id: 1 })))).toEqual({ status: 200 });
    for (let i = 0; i < 5; i++) expect((await outcome(throttle.guard("c@x.test", fail))).status).toBe(401);
    expect((await outcome(throttle.guard("c@x.test", fail))).status).toBe(429);
  });

  it("admits exactly five of ten concurrent attempts across case and whitespace variants", async () => {
    const throttle = createLoginThrottle({ now: clock().now });
    const variants = ["user@x.test", "User@X.test", " user@x.test ", "USER@x.TEST", "user@X.test "];
    let verified = 0;
    const slowFail = () => { verified += 1; return new Promise<null>((resolve) => setTimeout(() => resolve(null), 10)); };
    const results = await Promise.all(variants.concat(variants).map((address) => outcome(throttle.guard(address, slowFail))));
    expect(results.filter((r) => r.status === 401)).toHaveLength(5);
    expect(results.filter((r) => r.status === 429)).toHaveLength(5);
    expect(verified).toBe(5);
  });

  it("never evicts a protecting record when flooded, for accounts and for IPs", async () => {
    const time = clock();
    const throttle = createLoginThrottle({ now: time.now, capacity: 3 });
    const { fail } = counter();
    for (let i = 0; i < 5; i++) await throttle.guard("victim@x.test", fail);
    for (let i = 0; i < 20; i++) expect((await outcome(throttle.guard(`flood${i}@x.test`, fail))).status).toBe(401);
    expect((await outcome(throttle.guard("victim@x.test", fail))).status).toBe(429);
    for (const other of ["p1@x.test", "p2@x.test"]) for (let i = 0; i < 5; i++) await throttle.guard(other, fail);
    const closed = await outcome(throttle.guard("new@x.test", fail));
    expect(closed.status).toBe(429);
    expect(closed.retryAfter).toBeGreaterThanOrEqual(1);
    time.advance(30_001);
    expect((await outcome(throttle.guard("new@x.test", fail))).status).toBe(401);
    for (let i = 0; i < 5; i++) expect((await outcome(throttle.guard("victim@x.test", fail))).status).toBe(401);

    const app = express();
    app.use(rateLimit({ windowMs: 60_000, max: 2, capacity: 3, evictWhenFull: true, key: (req) => String(req.headers["x-client"]) }));
    app.get("/", (_req, res) => res.json({ ok: true }));
    app.use(errorMiddleware);
    const hit = async (client: string) => (await request(app).get("/").set("X-Client", client)).status;
    expect([await hit("blocked"), await hit("blocked"), await hit("blocked")]).toEqual([200, 200, 429]);
    for (let i = 0; i < 10; i++) expect(await hit(`client${i}`)).toBe(200);
    expect(await hit("blocked")).toBe(429);
  });
});

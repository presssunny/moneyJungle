import express from "express";
import request from "supertest";
import { afterEach, expect, it, vi } from "vitest";
import { clientKey, rateLimit } from "./rateLimit.middleware";
import { errorMiddleware } from "./error.middleware";

afterEach(() => vi.restoreAllMocks());
it("can isolate authenticated users sharing one IP without sharing their allowance", async () => {
  let authenticatedUser = 1;
  const app = express();
  app.use((req, _res, next) => { req.userId = authenticatedUser; next(); });
  app.use(rateLimit({ windowMs: 60000, max: 1, key: req => `user:${req.userId!}` }));
  app.get("/", (_req, res) => res.json({ ok: true }));
  app.use(errorMiddleware);
  expect((await request(app).get("/")).status).toBe(200);
  expect((await request(app).get("/")).status).toBe(429);
  authenticatedUser = 2;
  expect((await request(app).get("/")).status).toBe(200);
});
it("does not trust spoofed forwarding headers and recovers after the limit window", async () => {
  const now = vi.spyOn(Date, "now").mockReturnValue(100000);
  const app = express();
  app.use(rateLimit({ windowMs: 1000, max: 1 }));
  app.get("/", (_req, res) => res.json({ ok: true }));
  app.use(errorMiddleware);
  expect((await request(app).get("/").set("X-Forwarded-For", "1.1.1.1")).status).toBe(200);
  const blocked = await request(app).get("/").set("X-Forwarded-For", "2.2.2.2");
  expect(blocked.status).toBe(429);
  expect(blocked.headers["retry-after"]).toBe("1");
  now.mockReturnValue(101001);
  expect((await request(app).get("/")).status).toBe(200);
});
it("groups IPv6 clients by /64 and IPv4-mapped addresses by their IPv4", async () => {
  expect(clientKey("::ffff:203.0.113.5")).toBe(clientKey("203.0.113.5"));
  expect(clientKey("203.0.113.5")).not.toBe(clientKey("203.0.113.6"));
  expect(clientKey("2001:DB8:1:2::1")).toBe(clientKey("2001:0db8:0001:0002:ffff:eeee:dddd:cccc"));
  expect(clientKey("2001:db8:1:3::1")).not.toBe(clientKey("2001:db8:1:2::1"));
  let ip = "2001:db8:1:2::1";
  const app = express();
  app.use((req, _res, next) => { Object.defineProperty(req, "ip", { value: ip }); next(); });
  app.use(rateLimit({ windowMs: 60000, max: 1 }));
  app.get("/", (_req, res) => res.json({ ok: true }));
  app.use(errorMiddleware);
  expect((await request(app).get("/")).status).toBe(200);
  ip = "2001:db8:1:2:aaaa:bbbb:cccc:dddd";
  expect((await request(app).get("/")).status).toBe(429);
  ip = "2001:db8:1:3::1";
  expect((await request(app).get("/")).status).toBe(200);
});

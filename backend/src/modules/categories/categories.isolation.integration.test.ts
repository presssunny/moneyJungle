import crypto from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import app from "../../app";
import { prisma } from "../../config/database";
import { csrfForSession, sessionCookieName } from "../gate/sessionCookie";
import { ensureDefaultCategories } from "./defaultCategories";

// Synthetic: a system category belongs to everyone, so no user may rename or delete it; names stay unique per user.
let userId: number, otherId: number, token: string, otherToken: string;
const session = async (id: number) => { const t = crypto.randomBytes(32).toString("hex");
  await prisma.gateSession.create({ data: { userId: id, tokenHash: crypto.createHash("sha256").update(t).digest("hex"), expiresAt: new Date(Date.now() + 600000) } });return t; };
const as = (t: string) => ({ Cookie: `${sessionCookieName}=${t}`, "X-CSRF-Token": csrfForSession(t), Origin: "http://localhost:5173" });

beforeAll(async () => {
  userId = (await prisma.user.create({ data: { name: "__cat_iso", email: `${crypto.randomUUID()}@example.test` } })).id;
  otherId = (await prisma.user.create({ data: { name: "__cat_iso_other", email: `${crypto.randomUUID()}@example.test` } })).id;
  token = await session(userId);otherToken = await session(otherId);
});
afterAll(async () => { await prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } });await prisma.$disconnect(); });

describe("category ownership", () => {
  it("adds the new defaults once, keeps system categories read-only, and keeps names unique per user", async () => {
    await ensureDefaultCategories();
    const second = await ensureDefaultCategories();
    expect(second.created).toEqual([]);
    for (const [name, icon] of [["קיוסק", "🏪"], ["בזבוזים", "👛"]]) {
      const rows = await prisma.category.findMany({ where: { name, userId: null } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ type: "expense", icon, isDefault: true });
    }
    const list = await request(app).get("/api/categories").set(as(token));
    const kiosk = list.body.find((c: { name: string }) => c.name === "קיוסק");
    expect(kiosk).toBeTruthy();

    const rename = await request(app).patch(`/api/categories/${kiosk.id}`).set(as(token)).send({ name: "שלי" });
    expect(rename.status).toBe(403);
    expect((await prisma.category.findUnique({ where: { id: kiosk.id } }))?.name).toBe("קיוסק");

    const own = await request(app).post("/api/categories").set(as(token)).send({ name: "חוג", type: "expense" });
    expect((await request(app).patch(`/api/categories/${own.body.id}`).set(as(token)).send({ name: "בזבוזים" })).status).toBe(409);
    expect((await request(app).patch(`/api/categories/${own.body.id}`).set(as(token)).send({ name: "חוגים" })).status).toBe(200);
    expect((await request(app).patch(`/api/categories/${own.body.id}`).set(as(otherToken)).send({ name: "גנוב" })).status).toBe(404);
    expect((await request(app).delete(`/api/categories/${own.body.id}`).set(as(otherToken))).status).toBe(404);
    // Another user may hold the same name of her own: names are unique per user, not across users.
    expect((await request(app).post("/api/categories").set(as(otherToken)).send({ name: "חוגים", type: "expense" })).status).toBe(201);
  });
});

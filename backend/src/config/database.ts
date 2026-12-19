import { AsyncLocalStorage } from "node:async_hooks";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient, Prisma } from "../../generated/prisma/client";
import { env } from "./env";

/**
 * The mariadb driver reads pool options from the URL's query string. Explicit connect and acquire bounds mean no
 * database call (the readiness probe included) can wait forever for a connection. An option already in the URL wins.
 */
export function withPoolBounds(url: string, connectTimeoutMs: number, acquireTimeoutMs: number): string {
  const parsed = new URL(url);
  if (!parsed.searchParams.has("connectTimeout")) parsed.searchParams.set("connectTimeout", String(connectTimeoutMs));
  if (!parsed.searchParams.has("acquireTimeout")) parsed.searchParams.set("acquireTimeout", String(acquireTimeoutMs));
  return parsed.toString();
}

// Last line of defense: a test run must never open a pool on the real database. Messages name the rule, never the URL.
// VITEST too: a run under another config may keep NODE_ENV=development, but vitest always sets VITEST in the worker.
export function assertTestDatabase(ctx: { nodeEnv: string | undefined; vitest: string | undefined }, databaseUrl: string): void {
  if (ctx.nodeEnv !== "test" && ctx.vitest !== "true") return;
  let dbName: string;
  try {
    dbName = decodeURIComponent(new URL(databaseUrl).pathname.replace(/^\//, ""));
  } catch {
    throw new Error("בסביבת test חובה ש־DATABASE_URL יהיה כתובת תקינה של מסד בדיקות (שם המסד מסתיים ב־_test)");
  }
  if (!dbName.endsWith("_test")) throw new Error("בסביבת test מותר להתחבר רק למסד ששמו מסתיים ב־_test");
}

assertTestDatabase({ nodeEnv: env.NODE_ENV, vitest: process.env.VITEST }, env.DATABASE_URL);

const adapter = new PrismaMariaDb(withPoolBounds(env.DATABASE_URL, env.DB_CONNECT_TIMEOUT_MS, env.DB_ACQUIRE_TIMEOUT_MS));

const rootClient = new PrismaClient({ adapter });
const context = new AsyncLocalStorage<{client:Prisma.TransactionClient;userId:number;afterCommit:Array<()=>Promise<void>>}>();

// Existing domain services participate in the same import transaction. Nested
// transaction calls reuse it instead of committing independently.
export const prisma: PrismaClient = new Proxy(rootClient, {
  get(target, property) {
    const current = context.getStore()?.client;
    if (current && property === "$transaction") {
      return (operation: ((tx: Prisma.TransactionClient) => unknown) | Promise<unknown>[]) =>
        typeof operation === "function" ? operation(current) : Promise.all(operation);
    }
    const owner = current ?? target;
    const value = Reflect.get(owner, property);
    return typeof value === "function" ? value.bind(owner) : value;
  },
});

/** Serialize financial imports per owner, including workflow state and outputs. */
export async function withFinancialTransaction<T>(userId: number, action: () => Promise<T>): Promise<T> {
  const current=context.getStore();
  if(current) {
    if(current.userId!==userId) throw new Error("Cannot nest financial transactions for different owners");
    return action();
  }
  const afterCommit:Array<()=>Promise<void>>=[];
  const result=await rootClient.$transaction(async tx => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`);
    return context.run({client:tx,userId,afterCommit}, action);
  }, { timeout: 60000, maxWait: 15000 });
  for(const effect of afterCommit) await effect();
  return result;
}

export async function afterFinancialCommit(effect:()=>Promise<void>) {
  const current=context.getStore();
  if(current) current.afterCommit.push(effect);
  else await effect();
}

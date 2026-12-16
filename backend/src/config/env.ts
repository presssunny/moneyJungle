import "dotenv/config";
import path from "node:path";
import { z } from "zod";

const envSchema = z.object({
  PORT: z.coerce.number().default(3000),
  NODE_ENV: z.string().default("development"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  // Pre-multi-user shared login identity. No longer read by the running app
  // (modules/gate/credentials.ts now checks per-account email/passwordHash in
  // the DB) — kept optional, not removed, because
  // prisma/scripts/backfillMultiUserAuth.ts reads these to give the ONE
  // pre-existing account (created before this change) real login credentials
  // that match what its owner already knows, instead of a guessed value.
  APP_GATE_USERNAME: z.string().optional(),
  APP_GATE_PASSWORD: z.string().optional(),
  GATE_SESSION_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  SESSION_IDLE_MINUTES: z.coerce.number().int().min(5).max(1440).default(120),
  PUBLIC_ORIGIN: z.string().default(""),
  TRUST_PROXY: z.string().default("false"),
  HOST: z.string().default("127.0.0.1"),
  // Comma-separated allow-list of browser origins. Empty → allow all (dev only).
  CORS_ORIGIN: z.string().default(""),
  // Which AI vendor to talk to. Read only by modules/ai/ai.service.ts.
  // Kept a plain string, not an enum, so an unknown value fails loudly in that
  // one switch instead of killing app boot for every other feature.
  AI_PROVIDER: z.string().default("claude"),
  // Read only by modules/ai/providers/claudeProvider.ts — never anywhere else.
  // Optional on purpose: the app must boot without a key, so a missing key
  // surfaces when an AI call is made rather than taking the server down.
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_MODEL: z.string().default("claude-sonnet-5"),
  // Read only by modules/documents/documentStorage.service.ts. Relative paths
  // resolve under backend/ so the value stays portable across machines.
  DOCUMENT_STORAGE_DIR: z.string().default("storage/documents"),
  // Read only by modules/connections/credentialsCipher.ts: 32 bytes, base64.
  // Optional so the app boots without it; adding a bank connection then fails.
  BANK_CREDENTIALS_KEY: z.string().optional(),
  // M9.2: graceful shutdown bound (longer than a financial transaction's 60 s) and the readiness probe's bound.
  // Max 72 s: drain + 1 s grace + 5 s disconnect + 1 s stays below the systemd unit's TimeoutStopSec=80.
  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(5000).max(72000).default(65000),
  READY_TIMEOUT_MS: z.coerce.number().int().min(500).max(5000).default(2000),
  // Pool bounds (mariadb driver): opening a connection, and waiting for a free one. Queries themselves are not capped.
  DB_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(5000),
  DB_ACQUIRE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(10000),
  // C1: approved card-settlement exclusions (credit reconciliation). Off by default: while off, no calculation reads
  // `expenses.settlement_match_id`, so every figure is what it was before C1 — and the code still runs against a
  // database the C1 migration has not reached yet. Read only through countedExpense() in dashboard.repository.ts.
  CARD_SETTLEMENT_ENABLED: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
}).superRefine((value, ctx) => {
  if (value.NODE_ENV === "production") {
    try {
      const url = new URL(value.PUBLIC_ORIGIN);
      if (url.protocol !== "https:" || url.origin !== value.PUBLIC_ORIGIN) throw new Error();
    } catch { ctx.addIssue({ code: "custom", path: ["PUBLIC_ORIGIN"], message: "Production requires an exact HTTPS origin" }); }
    // M9.2 — messages name the rule, never the value (a DATABASE_URL holds a password).
    if (!["127.0.0.1", "::1", "localhost"].includes(value.HOST)) {
      ctx.addIssue({ code: "custom", path: ["HOST"], message: "Production listens on loopback only, behind the reverse proxy" });
    }
    let dbUser: string | null = null;
    try { const url = new URL(value.DATABASE_URL); if (["mysql:", "mariadb:"].includes(url.protocol)) dbUser = decodeURIComponent(url.username); } catch { /* reported below */ }
    if (dbUser === null) ctx.addIssue({ code: "custom", path: ["DATABASE_URL"], message: "Production requires a mysql:// or mariadb:// URL with a dedicated user" });
    else if (!dbUser || dbUser.toLowerCase() === "root") ctx.addIssue({ code: "custom", path: ["DATABASE_URL"], message: "Production must not connect as root or without a user; use the data-only service account" });
    // NGINX (deploy/nginx/moneyjungle.conf) proxies from 127.0.0.1 and overwrites X-Forwarded-For; without loopback
    // trust every client shares the proxy's address, and so one login rate-limit bucket.
    if (value.TRUST_PROXY !== "loopback") {
      ctx.addIssue({ code: "custom", path: ["TRUST_PROXY"], message: "Production runs behind the local reverse proxy; set TRUST_PROXY=loopback" });
    }
    if (!path.isAbsolute(value.DOCUMENT_STORAGE_DIR)) {
      ctx.addIssue({ code: "custom", path: ["DOCUMENT_STORAGE_DIR"], message: "Production requires an absolute document storage path outside the application" });
    }
  }
  if (!["false", "loopback"].includes(value.TRUST_PROXY)) {
    ctx.addIssue({ code: "custom", path: ["TRUST_PROXY"], message: "Use false for direct access or loopback for the local reverse proxy" });
  }
});

/** Pure validation, for tests: the same rules the process applies to its own environment. */
export function parseEnv(source: Record<string, string | undefined>) {
  return envSchema.safeParse(source);
}

const parsed = parseEnv(process.env);

if (!parsed.success) {
  console.error("Invalid environment variables:", parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;

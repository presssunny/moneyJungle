import { ApiError, TOO_MANY_ATTEMPTS_MESSAGE } from "../../utils/ApiError";
import { makeRoom } from "../../utils/boundedStore";

interface AccountRecord {
  failures: number;
  lastFailureAt: number;
  blockedUntil: number;
}

const FREE_FAILURES = 4;
const FIRST_DELAY_MS = 30_000;
const MAX_DELAY_MS = 900_000;
const FORGET_AFTER_MS = 24 * 60 * 60 * 1000;
const FULL_STORE_RETRY_AFTER_SECONDS = 60;
// ~200 bytes a record, so ~10 MB at the cap. Only records in an active delay resist eviction, so refusing every new
// address takes this many accounts all delayed at the same moment.
const DEFAULT_CAPACITY = 50_000;

/** The one spelling of a login address: the throttle key and the credential lookup both use it. */
export function normalizeLoginEmail(email: string): string {
  return email.trim().toLowerCase();
}

function delayAfter(failures: number): number {
  return failures <= FREE_FAILURES ? 0 : Math.min(MAX_DELAY_MS, FIRST_DELAY_MS * 2 ** (failures - FREE_FAILURES - 1));
}

/**
 * Progressive per-account delay, keyed by the typed address whether or not an account has it (no existence oracle).
 * guard() checks and records the attempt as a failure before its first await, so concurrent attempts see each
 * other and a burst gets the same five verifications as a sequence. Success deletes the record.
 */
export function createLoginThrottle(options: { now?: () => number; capacity?: number } = {}) {
  const { now = Date.now, capacity = DEFAULT_CAPACITY } = options;
  const records = new Map<string, AccountRecord>();
  const expired = (record: AccountRecord, at: number) => at - record.lastFailureAt >= FORGET_AFTER_MS;
  // A verify that throws (scrypt busy, database down) never checked the password, so its claim is given back.
  const refund = (key: string) => {
    const record = records.get(key);
    if (!record) return;
    record.failures -= 1;
    if (record.failures <= 0) records.delete(key);
    else record.blockedUntil = record.lastFailureAt + delayAfter(record.failures);
  };

  return {
    async guard<T>(email: string, verify: () => Promise<T | null>): Promise<T | null> {
      const key = normalizeLoginEmail(email);
      const at = now();
      let record = records.get(key);
      if (record && expired(record, at)) {
        records.delete(key);
        record = undefined;
      }
      if (record && at < record.blockedUntil) {
        throw ApiError.tooManyRequests(TOO_MANY_ATTEMPTS_MESSAGE, Math.max(1, Math.ceil((record.blockedUntil - at) / 1000)));
      }
      if (!record) {
        const roomy = makeRoom(records, capacity, (entry) => expired(entry, at), (entry) => entry.blockedUntil > at);
        if (!roomy) throw ApiError.tooManyRequests(TOO_MANY_ATTEMPTS_MESSAGE, FULL_STORE_RETRY_AFTER_SECONDS);
        record = { failures: 0, lastFailureAt: at, blockedUntil: 0 };
      }
      const failures = record.failures + 1;
      records.delete(key);
      records.set(key, { failures, lastFailureAt: at, blockedUntil: at + delayAfter(failures) });

      let identity: T | null;
      try {
        identity = await verify();
      } catch (error) {
        refund(key);
        throw error;
      }
      if (identity !== null) records.delete(key);
      return identity;
    },
  };
}

export const loginThrottle = createLoginThrottle();

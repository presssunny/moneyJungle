import { isIPv4, isIPv6 } from "node:net";
import { NextFunction, Request, Response } from "express";
import { ApiError, TOO_MANY_ATTEMPTS_MESSAGE } from "../utils/ApiError";
import { makeRoom } from "../utils/boundedStore";

interface Bucket {
  count: number;
  resetAt: number;
}

const FULL_STORE_RETRY_AFTER_SECONDS = 60;

function ipv4Hextets(address: string): string[] {
  const [a, b, c, d] = address.split(".").map(Number);
  return [((a << 8) | b).toString(16), ((c << 8) | d).toString(16)];
}

/**
 * One bucket per IPv4 address and per IPv6 /64: a single host usually owns a whole /64, so keying on the full
 * address would hand it 2^64 fresh allowances. IPv4-mapped IPv6 (::ffff:a.b.c.d) counts as its IPv4 address.
 */
export function clientKey(ip: string): string {
  const address = ip.split("%")[0];
  if (!isIPv6(address)) return address;
  const groups = (part: string) => (part ? part.split(":").flatMap((group) => (isIPv4(group) ? ipv4Hextets(group) : [group])) : []);
  const [head, tail] = address.includes("::") ? address.split("::") : [address, undefined];
  const left = groups(head);
  const right = groups(tail ?? "");
  const all = tail === undefined ? left : [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
  const hextets = all.map((group) => parseInt(group, 16));
  if (hextets.slice(0, 5).every((value) => value === 0) && hextets[5] === 0xffff) {
    return [hextets[6] >> 8, hextets[6] & 0xff, hextets[7] >> 8, hextets[7] & 0xff].join(".");
  }
  return `${hextets.slice(0, 4).map((value) => value.toString(16)).join(":")}::/64`;
}

/**
 * Minimal in-memory fixed-window rate limiter (no external dependency). On the login route it caps attempts per
 * client address across every account; per-account delays live in modules/gate/loginThrottle.ts. A full store refuses
 * new keys unless `evictWhenFull`, which drops the oldest entry that is not currently blocking anyone.
 * State is per-process; fine for this single-instance app.
 */
export function rateLimit(options: { windowMs: number; max: number; message?: string; key?: (req: Request) => string; capacity?: number; evictWhenFull?: boolean }) {
  const { windowMs, max, message = TOO_MANY_ATTEMPTS_MESSAGE, capacity = 10000, evictWhenFull = false } = options;
  const buckets = new Map<string, Bucket>();
  let nextCleanup = 0;

  return (req: Request, _res: Response, next: NextFunction) => {
    const key = options.key?.(req) ?? clientKey(req.ip ?? req.socket.remoteAddress ?? "unknown");
    const now = Date.now();
    if (now >= nextCleanup) {
      for (const [ip, entry] of buckets) if (entry.resetAt <= now) buckets.delete(ip);
      nextCleanup = now + Math.min(options.windowMs, 60000);
    }
    const bucket = buckets.get(key);

    if (!bucket || bucket.resetAt <= now) {
      const roomy = !bucket && evictWhenFull
        ? makeRoom(buckets, capacity, (entry) => entry.resetAt <= now, (entry) => entry.count >= max)
        : bucket !== undefined || buckets.size < capacity;
      if (!roomy) {
        throw ApiError.tooManyRequests(message, FULL_STORE_RETRY_AFTER_SECONDS);
      }
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }

    bucket.count += 1;
    if (bucket.count > max) {
      throw ApiError.tooManyRequests(message, Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)));
    }
    next();
  };
}

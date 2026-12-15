import type { Request } from "express";

/**
 * Error logging with an allowlist of fields (M9.2). An entry carries only: where it happened, the request id, the HTTP
 * method and the route pattern (never the path with its ids or the query), the user id, the error's class and code, and
 * project-relative code locations. It never carries an error message: any message — even a runtime TypeError or a JSON
 * SyntaxError, which quotes the malformed body — may hold a merchant, an amount, a token or a query value.
 */
const NAME = /^[A-Za-z][A-Za-z0-9_]{0,59}$/;
const CODE = /^[A-Z0-9_]{1,16}$/;
/** The part of a location worth keeping starts at one of these folders; everything before it is the machine's layout. */
const ANCHOR = /^(?:.*?[/])?((?:src|dist|generated|node_modules)[/].*)$/;

/** "at fn (/home/user/app/backend/src/x.ts:1:2)" → "at fn (src/x.ts:1:2)"; any other absolute location → "<path>". */
export function sanitizeFrame(line: string): string {
  const frame = line.trim().replace(/\\/g, "/").replace(/file:\/\/\/?/g, "/");
  const match = /^at (?:(.+?) \()?(.+?)\)?$/.exec(frame);
  if (!match) return "at <frame>";
  const fn = match[1] && /^[\w$.<>[\] ]{1,80}$/.test(match[1]) ? match[1] : match[1] ? "<fn>" : "";
  const location = match[2];
  let where: string;
  if (/^node:[\w/.-]+:\d+:\d+$/.test(location)) where = location;
  else {
    const anchored = ANCHOR.exec(location);
    where = anchored && /^[\w@./-]+:\d+:\d+$/.test(anchored[1]) ? anchored[1] : "<path>";
  }
  return (fn ? `at ${fn} (${where})` : `at ${where}`).slice(0, 160);
}

/** Removes anything value-like that a runtime message could still echo. */
function scrub(text: string): string {
  return text.replace(/https?:\/\/\S+/g, "<url>").replace(/\S+@\S+/g, "<email>").replace(/\b[A-Fa-f0-9]{32,}\b/g, "<token>").replace(/[A-Za-z0-9+/_-]{40,}={0,2}/g, "<token>")
    .replace(/\d+(?:[.,]\d+)*/g, "<num>").replace(/\s+/g, " ").slice(0, 160);
}

export function errorFields(err: unknown): { errorName: string; errorCode?: string; frames?: string[] } {
  if (!(err instanceof Error)) return { errorName: err === null ? "null" : typeof err };
  const errorName = NAME.test(err.name) ? err.name : "Error";
  const rawCode = (err as { code?: unknown }).code;
  const errorCode = typeof rawCode === "string" && CODE.test(rawCode) ? rawCode : undefined;
  // Frames only: the stack's first lines repeat the message, so only "at …" lines are read, then reduced to locations.
  const frames = (err.stack ?? "").split("\n").filter((line) => /^\s+at /.test(line)).slice(0, 6).map(sanitizeFrame);
  return { errorName, ...(errorCode ? { errorCode } : {}), ...(frames.length ? { frames } : {}) };
}

export function logError(scope: string, err: unknown, req?: Request): void {
  const route = req ? `${req.baseUrl}${typeof req.route?.path === "string" ? req.route.path : ""}` || undefined : undefined;
  const entry = {
    level: "error", scope: scrub(scope).slice(0, 80),
    ...(req?.requestId ? { requestId: req.requestId } : {}),
    ...(req ? { method: req.method } : {}),
    ...(route ? { route } : {}),
    ...(typeof req?.userId === "number" ? { userId: req.userId } : {}),
    ...errorFields(err),
  };
  console.error(JSON.stringify(entry));
}

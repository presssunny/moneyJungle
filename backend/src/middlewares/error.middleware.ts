import { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { Prisma } from "../../generated/prisma/client";
import { ApiError } from "../utils/ApiError";
import { env } from "../config/env";
import { logError } from "../utils/safeLog";

export function notFoundMiddleware(req: Request, res: Response) {
  res.status(404).json({ error: { message: `נתיב לא קיים: ${req.method} ${req.path}` } });
}

export function errorMiddleware(
  err: unknown,
  req: Request,
  res: Response,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  next: NextFunction
) {
  if (err instanceof ApiError) {
    if (err.retryAfterSeconds !== undefined) res.setHeader("Retry-After", String(err.retryAfterSeconds));
    return res.status(err.statusCode).json({
      error: { message: err.message, details: err.details },
    });
  }

  if (err instanceof ZodError) {
    return res.status(400).json({
      error: {
        message: "נתונים לא תקינים",
        details: err.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
    });
  }

  // A malformed JSON body is the client's error, not the server's: answered 400 and never logged — the parser's message
  // quotes the body itself.
  if (err instanceof SyntaxError && (err as { type?: unknown }).type === "entity.parse.failed") {
    return res.status(400).json({ error: { message: "גוף הבקשה אינו JSON תקין" } });
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") {
      return res.status(409).json({ error: { message: "פריט כזה כבר קיים" } });
    }
    if (err.code === "P2025") {
      return res.status(404).json({ error: { message: "הפריט לא נמצא" } });
    }
  }

  logError("Unhandled error", err, req); // allowlisted fields only — no values, parameters, body, cookies or tokens (M9.2)
  return res.status(500).json({
    error: {
      message: "שגיאת שרת פנימית",
      ...(env.NODE_ENV === "development" && err instanceof Error
        ? { details: err.message }
        : {}),
    },
  });
}

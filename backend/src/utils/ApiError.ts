export const TOO_MANY_ATTEMPTS_MESSAGE = "יותר מדי ניסיונות, נסי שוב מאוחר יותר";

export class ApiError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly details?: unknown,
    /** Sent as the Retry-After header by errorMiddleware. */
    public readonly retryAfterSeconds?: number
  ) {
    super(message);
    this.name = "ApiError";
  }

  static badRequest(message: string, details?: unknown) {
    return new ApiError(400, message, details);
  }

  static unauthorized(message = "לא מורשה") {
    return new ApiError(401, message);
  }

  static forbidden(message = "אין הרשאה") {
    return new ApiError(403, message);
  }

  static notFound(message = "לא נמצא") {
    return new ApiError(404, message);
  }

  static conflict(message: string) {
    return new ApiError(409, message);
  }

  static tooManyRequests(message = "יותר מדי בקשות", retryAfterSeconds?: number) {
    return new ApiError(429, message, undefined, retryAfterSeconds);
  }

  static internal(message = "שגיאת שרת פנימית") {
    return new ApiError(500, message);
  }
}

export class AppError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly fields?: Record<string, string>) {
    super(message);
    this.name = "AppError";
  }
}
export const badRequest = (message: string, fields?: Record<string, string>) => new AppError(400, "INVALID_REQUEST", message, fields);
export const unauthorised = (message = "Please sign in to continue.") => new AppError(401, "UNAUTHENTICATED", message);
export const forbidden = (message = "You do not have permission to do that.") => new AppError(403, "FORBIDDEN", message);
export const notFound = (what = "That record") => new AppError(404, "NOT_FOUND", `${what} could not be found.`);
export const conflict = (message: string, code = "CONFLICT") => new AppError(409, code, message);
export const tooMany = (message = "Too many attempts. Please wait a few minutes and try again.") => new AppError(429, "RATE_LIMITED", message);
export const unavailable = (message: string) => new AppError(503, "SERVICE_UNAVAILABLE", message);

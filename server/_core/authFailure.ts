import { HttpError } from "@shared/_core/errors";

export const UNAVAILABLE_TEXT =
  "The server is not responding right now. Try again in a moment.";

/**
 * Why a sign-in check failed, for the plain HTTP routes (stored files, drawings, models, export).
 * "Not signed in" (HttpError) is 401. Anything else means the session could not be checked at all, usually the
 * database not answering: that is 503, so the browser shows a retryable failure and not "sign in".
 * The tRPC path makes the same distinction in context.ts.
 */
export function authFailureStatus(error: unknown): 401 | 503 {
  return error instanceof HttpError ? 401 : 503;
}

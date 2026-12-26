import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { describeZodIssue, isServiceError } from "../services/errors.ts";
import { SeedParseError } from "@gt/core/server";

/**
 * One error shape for every API response:
 *   { "error": { "code": "validation" | "not_found" | "conflict" | "unauthorized" | "forbidden" | "rate_limited" | "internal", "message": "plain sentence" } }
 */
export interface ApiError {
  error: { code: string; message: string; details?: unknown };
}

export const apiError = (code: string, message: string, details?: unknown): ApiError => ({
  error: details === undefined ? { code, message } : { code, message, details },
});

/** A request path as it may be logged or echoed back: the calendar feed's address holds a secret. */
export const safePath = (path: string) => path.replace(/(calendar\/feed\/).*/is, "$1…");

export function onError(err: Error, c: Context) {
  if (isServiceError(err)) return c.json(apiError(err.code, err.message, err.details), err.status);
  if (err instanceof SeedParseError) return c.json(apiError("validation", err.message), 400);
  if (err instanceof HTTPException) {
    const status = err.status;
    const code = status === 401 ? "unauthorized" : status === 403 ? "forbidden" : status === 429 ? "rate_limited" : status === 413 ? "too_large" : "bad_request";
    const message =
      status === 415
        ? "Send the request body as JSON with the header Content-Type: application/json."
        : err.message || "The request couldn't be handled.";
    return c.json(apiError(status === 415 ? "validation" : code, message), status);
  }
  if (err instanceof SyntaxError && /JSON/i.test(err.message)) {
    return c.json(apiError("validation", "The request body isn't valid JSON."), 400);
  }
  console.error("[error]", c.req.method, safePath(c.req.path), err);
  return c.json(apiError("internal", "Something went wrong on the server. Check the container logs for details."), 500);
}

/** defaultHook for OpenAPIHono: turn zod validation failures into the standard error shape. */
export function validationHook(
  result: { success: true } | { success: false; error: { issues: readonly unknown[] } },
  c: Context,
) {
  if (!result.success) {
    const issues = result.error.issues as Parameters<typeof describeZodIssue>[0];
    return c.json(apiError("validation", describeZodIssue(issues), issues), 400);
  }
  return undefined;
}

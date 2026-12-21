/**
 * Typed service errors. Messages are plain, user-facing language; the HTTP layer maps `status` to a response.
 */
export abstract class ServiceError extends Error {
  abstract readonly status: 400 | 404 | 409;
  abstract readonly code: "not_found" | "conflict" | "validation";
  /** Extra, machine-readable facts for the error body (e.g. which titles matched). */
  readonly details?: unknown;
}

export class NotFoundError extends ServiceError {
  override readonly name = "NotFoundError";
  readonly status = 404;
  readonly code = "not_found";
}

export class ConflictError extends ServiceError {
  override readonly name = "ConflictError";
  readonly status = 409;
  readonly code = "conflict";
}

export class ValidationError extends ServiceError {
  override readonly name = "ValidationError";
  readonly status = 400;
  readonly code = "validation";
}

export const isServiceError = (e: unknown): e is ServiceError => e instanceof ServiceError;

type Issue = {
  code: string;
  path: PropertyKey[];
  message: string;
  minimum?: number | bigint;
  maximum?: number | bigint;
  origin?: string;
  expected?: string;
  values?: unknown[];
};

const TYPE_WORDS: Record<string, string> = {
  number: "a number",
  string: "text",
  boolean: "yes or no",
  array: "a list",
  object: "a group of fields",
  int: "a whole number",
};

/**
 * Turn the first zod issue into one plain sentence, e.g. "Yearly goal must be at least 1."
 * `labels` maps top-level keys to friendly names; array indexes become "row N".
 */
export function describeZodIssue(issues: readonly Issue[], labels: Record<string, string> = {}): string {
  const issue = issues[0];
  if (!issue) return "Something in the input isn't valid.";
  const parts = issue.path.map((p, i) =>
    typeof p === "number" ? `row ${p + 1}` : i === 0 ? (labels[String(p)] ?? String(p)) : String(p),
  );
  const where = parts.length ? parts.join(", ") : "The value";
  const unit = (n: number | bigint | undefined) => {
    const one = Number(n) === 1;
    return issue.origin === "array" ? (one ? "entry" : "entries") : issue.origin === "string" ? (one ? "character" : "characters") : "";
  };
  switch (issue.code) {
    case "too_small":
      return issue.origin === "array" || issue.origin === "string"
        ? `${where} needs at least ${String(issue.minimum)} ${unit(issue.minimum)}.`
        : `${where} must be at least ${String(issue.minimum)}.`;
    case "too_big":
      return issue.origin === "array" || issue.origin === "string"
        ? `${where} can have at most ${String(issue.maximum)} ${unit(issue.maximum)}.`
        : `${where} must be at most ${String(issue.maximum)}.`;
    case "invalid_type":
      return issue.message.includes("received undefined")
        ? `${where} is missing.`
        : `${where} must be ${TYPE_WORDS[issue.expected ?? ""] ?? issue.expected ?? "valid"}.`;
    case "invalid_value":
      return issue.values?.length
        ? `${where} must be one of: ${issue.values.map(String).join(", ")}.`
        : `${where} isn't valid.`;
    case "invalid_union":
      return `${where} isn't in a format the server understands.`;
    default:
      return `${where}: ${issue.message.replace(/[.!?]$/, "")}.`;
  }
}

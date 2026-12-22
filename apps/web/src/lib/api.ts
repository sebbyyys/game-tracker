/**
 * Thin fetch client for the Game Tracker API.
 * - All URLs are relative to the injected base path, so the app works on a subdomain or a subpath.
 * - Sends `x-gt-client` (the server's CSRF guard for cookie-authenticated writes).
 * - Errors become ApiError with the server's plain-language message.
 */
/** Base path injected by the server as <meta name="gt-base"> ("" on a subdomain, "/games" on a subpath). */
export const BASE =
  (typeof document !== "undefined" && document.querySelector<HTMLMetaElement>('meta[name="gt-base"]')?.content) || "";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  /** `error.details` from the server (for example `{ gameId }` on a 409). */
  readonly details?: Record<string, unknown>;
  constructor(message: string, status: number, code: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

type Listener = () => void;
const unauthorizedListeners = new Set<Listener>();
/** Called whenever the server says the session is gone (401), so the shell can show the login screen. */
export const onUnauthorized = (fn: Listener) => {
  unauthorizedListeners.add(fn);
  return () => {
    unauthorizedListeners.delete(fn);
  };
};

export interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  json?: unknown;
  body?: BodyInit;
  query?: Record<string, string | number | boolean | null | undefined>;
  signal?: AbortSignal;
}

export async function api<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const url = new URL(`${BASE}${path}`, window.location.origin);
  for (const [k, v] of Object.entries(opts.query ?? {})) if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
  const headers: Record<string, string> = { "x-gt-client": "web", accept: "application/json" };
  let body = opts.body;
  if (opts.json !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(opts.json);
  }
  let res: Response;
  try {
    res = await fetch(url, { method: opts.method ?? "GET", headers, body, credentials: "same-origin", signal: opts.signal });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError("Can't reach the server. Check that the container is running and you're on the same network.", 0, "network");
  }
  if (res.status === 401 && !path.startsWith("/api/auth/")) unauthorizedListeners.forEach((fn) => fn());
  const type = res.headers.get("content-type") ?? "";
  const data = type.includes("application/json") ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    const err = (data as { error?: { message?: string; code?: string; details?: Record<string, unknown> } } | null)?.error;
    throw new ApiError(err?.message ?? `The server answered ${res.status}.`, res.status, err?.code ?? "http", err?.details);
  }
  return data as T;
}

/** A change that can be undone: every mutation returns the activity id. */
export interface Mutation<T> {
  result: T;
  activityId: number;
  /** For a change made in two calls (start, then log): the earlier activity, undone after this one. */
  thenUndo?: number[];
}

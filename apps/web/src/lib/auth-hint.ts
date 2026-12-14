/**
 * What the app knew about sign-in last time, so the first paint doesn't wait for `/api/auth/status`.
 * - `<meta name="gt-auth" content="none">` (injected by the server) means there is no login at all.
 * - Otherwise the last known state is kept in localStorage: "in" renders the app at once (a 401 still shows the login),
 *   anything else waits for the status so a signed-out visitor never sees the app shell flash by.
 */
const KEY = "gt-auth";

export function readAuthHint(): "none" | "in" | "out" | null {
  if (typeof document === "undefined") return null;
  if (document.querySelector<HTMLMetaElement>('meta[name="gt-auth"]')?.content === "none") return "none";
  try {
    const v = localStorage.getItem(KEY);
    return v === "in" || v === "out" || v === "none" ? v : null;
  } catch {
    return null;
  }
}

export function writeAuthHint(v: "none" | "in" | "out") {
  try {
    localStorage.setItem(KEY, v);
  } catch {
    /* private mode */
  }
}

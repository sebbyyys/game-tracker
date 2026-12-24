import { NOT_IN_DEMO, type FromWorker, type Restart, type ToWorker } from "./protocol.ts";

/**
 * Sends the page's own `/api/*` calls to the in-browser server (worker.ts) instead of the network. Everything else
 * goes through the normal fetch, and the demo's test asserts that none of it leaves this site.
 */
const BASE = document.querySelector<HTMLMetaElement>('meta[name="gt-base"]')?.content ?? "";
const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });

type Pending = { resolve: (r: Extract<FromWorker, { type: "response" }>) => void };
const pending = new Map<number, Pending>();
let nextId = 1;

export const status: { persistent: boolean | null; failed: string | null; restarted: Restart } = { persistent: null, failed: null, restarted: null };
const listeners = new Set<() => void>();
export const onStatus = (fn: () => void) => void listeners.add(fn);

let resetDone: (() => void) | null = null;
worker.onmessage = (ev: MessageEvent<FromWorker>) => {
  const m = ev.data;
  if (m.type === "response") {
    pending.get(m.id)?.resolve(m);
    pending.delete(m.id);
  } else if (m.type === "ready") {
    status.persistent = m.persistent;
    status.restarted = m.restarted;
    listeners.forEach((f) => f());
  } else if (m.type === "failed") {
    status.failed = m.message;
    listeners.forEach((f) => f());
  } else if (m.type === "reset-done") {
    resetDone?.();
  }
};
const post = (m: ToWorker, transfer: Transferable[] = []) => worker.postMessage(m, transfer);

/** Throws away this browser's demo database; the next load seeds a fresh one. */
export async function resetDemo(): Promise<void> {
  await new Promise<void>((resolve) => {
    resetDone = resolve;
    post({ type: "reset" });
    setTimeout(resolve, 8000);
  });
}

/** The path inside the in-browser server for a same-site API URL, or null for anything else. */
function apiPath(url: URL): string | null {
  if (url.origin !== location.origin) return null;
  const rest = url.pathname.startsWith(`${BASE}/`) ? url.pathname.slice(BASE.length) : null;
  return rest && (rest.startsWith("/api/") || rest === "/healthz") ? rest + url.search : null;
}

async function call(req: Request, path: string): Promise<Response> {
  if (req.signal.aborted) throw new DOMException("Aborted", "AbortError");
  const body = req.method === "GET" || req.method === "HEAD" ? null : await req.arrayBuffer();
  const id = nextId++;
  const reply = new Promise<Extract<FromWorker, { type: "response" }>>((resolve, reject) => {
    pending.set(id, { resolve });
    req.signal.addEventListener("abort", () => {
      pending.delete(id);
      reject(new DOMException("Aborted", "AbortError"));
    });
  });
  const headers = [...req.headers.entries()].filter(([k]) => k !== "accept-encoding");
  post({ type: "fetch", id, method: req.method, path, headers, body }, body ? [body] : []);
  const r = await reply;
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: r.headers });
}

const realFetch = window.fetch.bind(window);
window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
  const req = new Request(input, init);
  const path = apiPath(new URL(req.url));
  return path ? call(req, path) : realFetch(req);
};

// Links that download an API file (the activity CSV, a backup) are plain links, so fetch them here and save the result.
document.addEventListener(
  "click",
  (e) => {
    const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey) return;
    const path = apiPath(new URL(a.href, location.href));
    if (!path) return;
    e.preventDefault();
    void call(new Request(new URL(a.href, location.href)), path).then(async (res) => {
      if (!res.ok) {
        // Say so, rather than leave a link that does nothing. (Loaded late: this file runs before the app.)
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        const { toast } = await import("../../web/src/lib/undo.ts");
        return void toast(body?.error?.message ?? NOT_IN_DEMO, { tone: "error" });
      }
      const name = /filename="?([^";]+)"?/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "download";
      const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(await res.blob()), download: name });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    });
  },
  true,
);

// There is no service worker in the demo (nothing to cache offline, and the site lives under a subpath).
if ("serviceWorker" in navigator) Object.defineProperty(navigator.serviceWorker, "register", { value: () => new Promise(() => {}) });

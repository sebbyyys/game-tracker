/**
 * A picture that failed to load is tried again. One store for the whole app, keyed by address: the box whose <img>
 * fails falls back at once, and the address is asked for in the background until it works or turns out not to exist.
 */
import { useCallback, useSyncExternalStore } from "react";

export type ProbeResult = "ok" | "gone" | "later";

const WAITS_MS = [3_000, 15_000, 60_000];
/** Coming back to the window or online tries again, at most this often. */
const WAKE_GAP_MS = 10_000;
const MAX_PROBES = 4;
/** After this many probes that answered fine while the picture still didn't show, the file is taken to be broken. */
const MAX_ROUNDS = 2;
const PROBE_LIMIT_MS = 60_000;

interface Entry {
  failed: boolean;
  /** Never asked again: there is none, or what there is doesn't show. */
  settled: boolean;
  /** Timed tries used up. */
  tries: number;
  rounds: number;
  queued: boolean;
  probing: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  /** The boxes on screen that could show it. */
  listeners: Set<() => void>;
}

export function createArtRetry(probe: (src: string) => Promise<ProbeResult>) {
  const entries = new Map<string, Entry>();
  const queue: string[] = [];
  let running = 0;
  let woke = -Infinity;

  const entry = (src: string): Entry => {
    let e = entries.get(src);
    if (!e) entries.set(src, (e = { failed: false, settled: false, tries: 0, rounds: 0, queued: false, probing: false, timer: null, listeners: new Set() }));
    return e;
  };
  const tell = (e: Entry) => [...e.listeners].forEach((l) => l());

  /** Nothing on screen needs it: stop, and keep only what is known about a missing or broken one. */
  const drop = (src: string, e: Entry) => {
    if (e.timer) clearTimeout(e.timer);
    e.timer = null;
    const at = queue.indexOf(src);
    if (at >= 0) queue.splice(at, 1);
    e.queued = false;
    if (!e.settled && !e.probing) entries.delete(src);
  };

  const answered = (src: string, e: Entry, result: ProbeResult) => {
    if (result === "gone") e.settled = true;
    else if (result === "ok") {
      e.failed = false;
      e.rounds++;
      e.tries = 0;
      tell(e);
    }
    if (e.listeners.size === 0) return drop(src, e);
    if (result === "later" && e.tries < WAITS_MS.length) {
      e.timer = setTimeout(() => {
        e.timer = null;
        ask(src);
      }, WAITS_MS[e.tries++]);
    }
  };

  const pump = () => {
    while (running < MAX_PROBES && queue.length > 0) {
      const src = queue.shift()!;
      const e = entries.get(src);
      if (!e) continue;
      e.queued = false;
      e.probing = true;
      running++;
      void probe(src)
        .catch((): ProbeResult => "later")
        .then((result) => {
          running--;
          e.probing = false;
          answered(src, e, result);
          pump();
        });
    }
  };

  const ask = (src: string): boolean => {
    const e = entries.get(src);
    if (!e || !e.failed || e.settled || e.queued || e.probing || e.listeners.size === 0) return false;
    // Asked early: the wait that was running starts again afterwards.
    if (e.timer) {
      clearTimeout(e.timer);
      e.timer = null;
      e.tries--;
    }
    e.queued = true;
    queue.push(src);
    pump();
    return true;
  };

  return {
    failed: (src: string): boolean => entries.get(src)?.failed ?? false,

    /** An <img> of this address failed. */
    fail(src: string) {
      const e = entry(src);
      if (e.failed) return;
      e.failed = true;
      if (e.rounds >= MAX_ROUNDS) e.settled = true;
      tell(e);
      ask(src);
    },

    /** An <img> of this address showed. */
    loaded(src: string) {
      const e = entries.get(src);
      if (e && !e.failed) e.rounds = 0;
    },

    subscribe(src: string, listener: () => void): () => void {
      const e = entry(src);
      e.listeners.add(listener);
      // It failed before anything was listening.
      if (e.tries === 0) ask(src);
      return () => {
        e.listeners.delete(listener);
        // Not at once: a box that is drawn again listens again straight away.
        if (e.listeners.size === 0) {
          queueMicrotask(() => {
            if (e.listeners.size === 0 && entries.get(src) === e) drop(src, e);
          });
        }
      };
    },

    /** Something happened that may have fixed it: the window is back, or the network. */
    wake() {
      if (Date.now() - woke < WAKE_GAP_MS) return;
      let asked = false;
      for (const src of entries.keys()) asked = ask(src) || asked;
      if (asked) woke = Date.now();
    },
  };
}

/** Asks for the picture past the browser's cache, so that what arrives is what the next <img> gets. */
export async function probeImage(src: string): Promise<ProbeResult> {
  const stop = new AbortController();
  const limit = setTimeout(() => stop.abort(), PROBE_LIMIT_MS);
  try {
    const res = await fetch(src, { cache: "reload", credentials: "same-origin", signal: stop.signal });
    if (res.status === 404 || res.status === 410) return "gone";
    if (!res.ok) return "later";
    await res.blob();
    // Decoded before the box gets it, so it appears without the box standing empty first.
    if (typeof Image !== "undefined") {
      const img = new Image();
      img.src = src;
      await img.decode().catch(() => {});
    }
    return "ok";
  } catch {
    return "later";
  } finally {
    clearTimeout(limit);
  }
}

export const artRetry = createArtRetry(probeImage);

if (typeof window !== "undefined") {
  const wake = () => artRetry.wake();
  window.addEventListener("focus", wake);
  window.addEventListener("online", wake);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") wake();
  });
}

/** The store, for a box that may show these addresses: it is drawn again only when one of them fails or comes back. */
export function useArtRetry(srcs: readonly string[]) {
  const key = srcs.join("\n");
  const subscribe = useCallback(
    (listener: () => void) => {
      const offs = key ? key.split("\n").map((src) => artRetry.subscribe(src, listener)) : [];
      return () => offs.forEach((off) => off());
    },
    [key],
  );
  useSyncExternalStore(subscribe, () => srcs.map((src) => (artRetry.failed(src) ? "1" : "0")).join(""));
  return artRetry;
}

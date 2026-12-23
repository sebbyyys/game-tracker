import { useSyncExternalStore } from "react";
import { queryClient, undoActivity } from "./queries.ts";

/**
 * Toasts with Undo: destructive or significant actions don't ask for confirmation;
 * they happen, and a toast offers Undo for a few seconds (the server's activity log does the undo).
 */
/** An extra button on a toast, e.g. "Open game". */
export interface ToastAction {
  label: string;
  run: () => void;
  /** The toast stays after it (the button is an extra, e.g. "Share" beside Undo). */
  keep?: boolean;
}

export interface Toast {
  id: number;
  message: string;
  activityId?: number;
  /** Earlier activities the same Undo takes back, after `activityId`. */
  thenUndo?: number[];
  action?: ToastAction;
  tone: "info" | "error";
  undone?: boolean;
  /** How long it lasts in all, and how much of that was left when the timer last started or stopped (ms). */
  life: number;
  left: number;
  /** Waiting (pointer or keyboard focus on it, its Undo running, or a newer one covering it): the timer is stopped. */
  held: boolean;
}

/** What is keeping a toast open. "covered": on a phone, where only the newest shows, a newer one is over it. */
export type Hold = "pointer" | "focus" | "undo" | "covered";

let toasts: Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const TTL = 7000;
const UNDONE_TTL = 2000;
/** A sentence saying what is back takes longer to read than "Undone.". */
const UNDONE_READ_TTL = 4000;
/** After being held, a toast stays at least this long. */
const MIN_AFTER_HOLD = 2000;
const clocks = new Map<number, { since: number; timer?: ReturnType<typeof setTimeout>; holds: Set<Hold> }>();

function startClock(id: number, ms: number) {
  const c = clocks.get(id);
  if (!c) return;
  clearTimeout(c.timer);
  c.since = Date.now();
  c.timer = setTimeout(() => dismiss(id), ms);
}

const inUse = (id: number) => [...(clocks.get(id)?.holds ?? [])].some((h) => h !== "covered");

function patch(id: number, p: Partial<Toast>) {
  toasts = toasts.map((t) => (t.id === id ? { ...t, ...p } : t));
  emit();
}

export function toast(message: string, opts: { activityId?: number; thenUndo?: number[]; tone?: Toast["tone"]; action?: ToastAction } = {}) {
  const life = opts.tone === "error" ? TTL * 1.5 : TTL;
  const t: Toast = { id: nextId++, message, activityId: opts.activityId, thenUndo: opts.thenUndo, action: opts.action, tone: opts.tone ?? "info", life, left: life, held: false };
  // Three at most: make room by dropping the oldest one that nobody is using. Where some wait covered (phones), one with
  // nothing to undo goes first: the new toast replaces it anyway.
  while (toasts.length > 2) {
    const free = toasts.filter((x) => !inUse(x.id));
    const oldest = (toasts.some((x) => clocks.get(x.id)?.holds.has("covered")) && free.find((x) => !x.activityId && !x.action && x.tone !== "error")) || free[0];
    if (!oldest) break;
    dismiss(oldest.id);
  }
  toasts = [...toasts, t];
  clocks.set(t.id, { since: 0, holds: new Set() });
  startClock(t.id, life);
  emit();
  return t.id;
}

export function dismiss(id: number) {
  clearTimeout(clocks.get(id)?.timer);
  clocks.delete(id);
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

/** Stops the timer while a toast is being used. */
export function hold(id: number, by: Hold) {
  const t = toasts.find((x) => x.id === id);
  const c = clocks.get(id);
  if (!t || !c) return;
  const first = c.holds.size === 0;
  c.holds.add(by);
  if (!first) return;
  clearTimeout(c.timer);
  patch(id, { held: true, left: Math.max(0, t.left - (Date.now() - c.since)) });
}

/** Restarts the timer with what was left (two seconds at least) once nothing holds the toast. */
export function release(id: number, by: Hold) {
  const t = toasts.find((x) => x.id === id);
  const c = clocks.get(id);
  if (!t || !c || !c.holds.delete(by) || c.holds.size > 0) return;
  const left = Math.max(MIN_AFTER_HOLD, t.left);
  patch(id, { held: false, left });
  startClock(id, left);
}

/** Puts a toast under a newer one, or brings it back. Nothing can be pointing at or focused on a toast that isn't shown. */
export function cover(id: number, under: boolean) {
  if (!under) return release(id, "covered");
  hold(id, "covered");
  const holds = clocks.get(id)?.holds;
  holds?.delete("pointer");
  holds?.delete("focus");
}

export async function undo(t: Toast) {
  if (!t.activityId) return;
  hold(t.id, "undo"); // the message must not run out while the request is on its way
  try {
    let back: string | undefined;
    for (const id of [t.activityId, ...(t.thenUndo ?? [])]) back = (await undoActivity(id)).result?.message;
    // Two changes at once (start, then log) have no single thing to name.
    const message = (!t.thenUndo?.length && back) || "Undone.";
    const life = message === "Undone." ? UNDONE_TTL : UNDONE_READ_TTL;
    patch(t.id, { message, undone: true, activityId: undefined, action: undefined, life, left: life });
    await queryClient.invalidateQueries({ queryKey: ["data"] });
    release(t.id, "undo");
  } catch (e) {
    dismiss(t.id);
    toast((e as Error).message, { tone: "error" });
  }
}

export function useToasts(): Toast[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => toasts,
  );
}

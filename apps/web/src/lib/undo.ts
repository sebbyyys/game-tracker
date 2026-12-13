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
}

export interface Toast {
  id: number;
  message: string;
  activityId?: number;
  action?: ToastAction;
  tone: "info" | "error";
  undone?: boolean;
}

let toasts: Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const TTL = 7000;

export function toast(message: string, opts: { activityId?: number; tone?: Toast["tone"]; action?: ToastAction } = {}) {
  const t: Toast = { id: nextId++, message, activityId: opts.activityId, action: opts.action, tone: opts.tone ?? "info" };
  toasts = [...toasts.slice(-2), t];
  emit();
  setTimeout(() => dismiss(t.id), opts.tone === "error" ? TTL * 1.5 : TTL);
  return t.id;
}

export function dismiss(id: number) {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

export async function undo(t: Toast) {
  if (!t.activityId) return;
  try {
    await undoActivity(t.activityId);
    toasts = toasts.map((x) => (x.id === t.id ? { ...x, message: "Undone.", undone: true, activityId: undefined, action: undefined } : x));
    emit();
    await queryClient.invalidateQueries({ queryKey: ["data"] });
    setTimeout(() => dismiss(t.id), 2000);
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

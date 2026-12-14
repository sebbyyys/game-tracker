import { AlertCircle } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { dismiss, undo, useToasts, type Toast } from "../lib/undo.ts";
import { Icon } from "./ui.tsx";

/** How long each kind stays (matches lib/undo.ts: 7s, 10.5s for errors, 2s once undone). Only drives the progress line. */
const lifeOf = (t: Toast) => (t.undone ? 2 : t.tone === "error" ? 10.5 : 7);

/**
 * Toast stack, bottom centre (above the tab bar on phones). A top-layer popover, so toasts stay visible over a modal dialog.
 * Toasts grow in from the bottom and push the stack up; a dismissed toast is kept for the exit transition, fades, then collapses.
 */
export function Toaster() {
  const live = useToasts();
  const [leaving, setLeaving] = useState<Toast[]>([]);
  const prev = useRef<Toast[]>([]);
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const gone = prev.current.filter((p) => !live.some((l) => l.id === p.id));
    prev.current = live;
    if (gone.length === 0) return;
    setLeaving((l) => [...l, ...gone]);
    const t = setTimeout(() => setLeaving((l) => l.filter((x) => !gone.includes(x))), 260);
    return () => clearTimeout(t);
  }, [live]);

  useEffect(() => {
    const el = host.current;
    if (el && !el.matches(":popover-open")) {
      try {
        el.showPopover();
      } catch {
        /* unsupported: .toasts is position: fixed anyway */
      }
    }
  }, []);
  // A modal dialog opened after the stack would cover it; re-show to move the stack back on top (only when a dialog is open).
  useEffect(() => {
    const el = host.current;
    if (live.length && el?.matches(":popover-open") && document.querySelector("dialog[open]")) {
      try {
        el.hidePopover();
        el.showPopover();
      } catch {
        /* ignore */
      }
    }
  }, [live.length]);

  const all = [...live, ...leaving.filter((l) => !live.some((x) => x.id === l.id))].sort((a, b) => a.id - b.id);
  return (
    <div ref={host} className="toasts" popover="manual" role="status" aria-live="polite" aria-label="Notifications">
      {all.map((t) => {
        const exit = !live.some((l) => l.id === t.id);
        return (
          <div key={t.id} className="toast-slot" data-state={exit ? "exit" : undefined}>
            <div className="toast-clip">
              <div className={`toast${t.tone === "error" ? " error" : ""}${t.undone ? " undone" : ""}`}>
                {t.tone === "error" ? <Icon icon={AlertCircle} /> : null}
                <span>{t.message}</span>
                {t.action ? (
                  <button
                    onClick={() => {
                      t.action!.run();
                      dismiss(t.id);
                    }}
                  >
                    {t.action.label}
                  </button>
                ) : null}
                {t.activityId ? (
                  <button onClick={() => void undo(t)}>Undo</button>
                ) : (
                  <button aria-label="Dismiss" onClick={() => dismiss(t.id)}>
                    OK
                  </button>
                )}
                <i key={t.undone ? "u" : "l"} className="bar" aria-hidden="true" style={{ "--life": `${lifeOf(t)}s` } as CSSProperties} />
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

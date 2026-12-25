import { AlertCircle } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { cover, dismiss, hold, release, undo, useToasts, type Toast } from "../lib/undo.ts";
import { usePhone } from "../lib/use-media.ts";
import "../styles/toast-phone.css";
import { Icon } from "./ui.tsx";

/**
 * Toast stack, bottom centre (above the tab bar on phones). A top-layer popover, so toasts stay visible over a modal dialog.
 * Toasts grow in from the bottom and push the stack up; a dismissed toast is kept for the exit transition, fades, then collapses.
 * A toast under the pointer, or holding keyboard focus, waits (lib/undo.ts). A tap only holds it for as long as the finger is down.
 * Phones show the newest only. One it replaces goes, unless it is an error or can still undo something: that one waits, then comes back.
 */
export function Toaster() {
  const live = useToasts();
  const [leaving, setLeaving] = useState<Toast[]>([]);
  const prev = useRef<Toast[]>([]);
  const host = useRef<HTMLDivElement>(null);
  const phone = usePhone();
  const top = live[live.length - 1]?.id;
  const under = (id: number) => phone && top !== undefined && id !== top;

  useEffect(() => {
    for (const t of live) {
      if (under(t.id) && !t.activityId && !t.action && t.tone !== "error" && !t.held) dismiss(t.id);
      else cover(t.id, under(t.id));
    }
  }, [live, phone]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const gone = prev.current.filter((p) => !live.some((l) => l.id === p.id));
    prev.current = live;
    if (gone.length === 0) return;
    setLeaving((l) => [...l, ...gone]);
    // Not cancelled when the next toast comes or goes within that time, or these would never be taken off the page.
    setTimeout(() => setLeaving((l) => l.filter((x) => !gone.includes(x))), 260);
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
          <div key={t.id} className="toast-slot" data-state={exit ? "exit" : undefined} data-covered={under(t.id) || undefined}>
            <div className="toast-clip">
              <div
                className={`toast${t.tone === "error" ? " error" : ""}${t.undone ? " undone" : ""}`}
                onPointerEnter={() => hold(t.id, "pointer")}
                onPointerLeave={() => release(t.id, "pointer")}
                onFocus={(e) => {
                  // Keyboard focus only: a clicked or tapped button keeps focus, which would hold the toast for good.
                  if (e.target.matches(":focus-visible")) hold(t.id, "focus");
                }}
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget)) release(t.id, "focus");
                }}
              >
                {t.tone === "error" ? <Icon icon={AlertCircle} /> : null}
                <span>{t.message}</span>
                {t.action ? (
                  <button
                    onClick={() => {
                      t.action!.run();
                      if (!t.action!.keep) dismiss(t.id);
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
                {/* A new line each time the timer stops or starts, begun part-way through so it shows what is really left. */}
                <i key={`${t.life}-${t.left}-${t.held}`} className="bar" aria-hidden="true" style={{ "--life": `${t.life}ms`, animationDelay: `${t.left - t.life}ms`, animationPlayState: t.held ? "paused" : "running" } as CSSProperties} />
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

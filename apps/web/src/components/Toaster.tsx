import { AlertCircle } from "lucide-react";
import { dismiss, undo, useToasts } from "../lib/undo.ts";
import { Icon } from "./ui.tsx";

/** Undo toasts (bottom centre; above the tab bar on phones). */
export function Toaster() {
  const toasts = useToasts();
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast${t.tone === "error" ? " error" : ""}`}>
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
        </div>
      ))}
    </div>
  );
}

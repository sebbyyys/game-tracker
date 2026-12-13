import { X } from "lucide-react";
import { useEffect, useId, useRef, type FormEvent, type ReactNode } from "react";
import { Icon } from "./ui.tsx";

/**
 * Modal built on <dialog> (focus trap, Esc and backdrop for free). Renders a form so Enter submits.
 * Bottom sheet on phones (CSS).
 */
export function Dialog({
  open,
  onClose,
  title,
  sub,
  children,
  footer,
  onSubmit,
  width,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  sub?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  onSubmit?: (e: FormEvent) => void;
  width?: number;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="mdlg"
      aria-labelledby={titleId}
      style={width ? { width: `min(${width}px, calc(100vw - 24px))` } : undefined}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      {open ? (
        <form
          method="dialog"
          className="contents"
          onSubmit={(e) => {
            if (onSubmit) {
              e.preventDefault();
              onSubmit(e);
            }
          }}
        >
          <div className="dh">
            <div className="min-w-0">
              <h2 id={titleId}>{title}</h2>
              {sub ? <p>{sub}</p> : null}
            </div>
            <button type="button" className="ibtn2 x" aria-label="Close" onClick={onClose}>
              <Icon icon={X} />
            </button>
          </div>
          <div className="db">{children}</div>
          {footer ? <div className="df">{footer}</div> : null}
        </form>
      ) : null}
    </dialog>
  );
}

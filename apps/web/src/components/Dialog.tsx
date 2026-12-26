import { X } from "lucide-react";
import { useEffect, useId, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { IconButton } from "./ui.tsx";

/**
 * Modal built on <dialog> (focus trap, Esc and backdrop for free). Renders a form so Enter submits.
 * Centred on desktop, a bottom sheet on phones (CSS). Enter and exit are CSS transitions on the [open] state;
 * when `open` flips to false the content stays mounted until the exit finishes, so the dialog fades out whole.
 * Focus goes to `[data-autofocus]`, else the body's first control when that is a field, else the dialog itself (never the close button).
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
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      // The body's first control, if it is a field (a row of option buttons first means: leave focus on the dialog, no ring).
      const first = d.querySelector<HTMLElement>("[data-autofocus]") ?? d.querySelector<HTMLElement>(".db :is(input:not([type=hidden]), textarea, select, button, [href], [tabindex]):not([disabled]):not([tabindex='-1'])");
      const field = first?.matches("[data-autofocus], input, textarea, select") ? first : null;
      (field ?? d).focus({ preventScroll: true });
    }
    if (!open) {
      // Esc has already closed it by now; its content still has to go.
      if (d.open) d.close();
      const t = setTimeout(() => setMounted(false), 200);
      return () => clearTimeout(t);
    }
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="mdlg"
      aria-labelledby={titleId}
      tabIndex={-1}
      style={width ? ({ "--dlg-w": `${width}px` } as CSSProperties) : undefined}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      {open || mounted ? (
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
            <IconButton icon={X} label="Close" className="x" onClick={onClose} />
          </div>
          <div className="db">{children}</div>
          {footer ? <div className="df">{footer}</div> : null}
        </form>
      ) : null}
    </dialog>
  );
}

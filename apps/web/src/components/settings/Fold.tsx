import { ChevronDown } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Icon } from "../ui.tsx";

/**
 * A long part of Settings, folded by default with a short status. While it has unsaved changes it opens and stays open,
 * so nothing that will be saved is out of sight.
 */
export function Fold({
  title,
  status,
  tone,
  dirty,
  name,
  openOnLink,
  defaultOpen,
  children,
}: {
  /** A heading element, or plain words that become one. */
  title: ReactNode;
  status?: ReactNode;
  tone?: "on" | "bad";
  dirty?: boolean;
  /** Folds sharing a name open one at a time. */
  name?: string;
  /** Also opens when a link goes to the section it is in. */
  openOnLink?: boolean;
  /** Opens by itself once this is true. */
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(!!defaultOpen);
  useEffect(() => {
    if (dirty || defaultOpen) setOpen(true);
  }, [dirty, defaultOpen]);
  return (
    <details className="st-fold" open={open} name={name} data-onlink={openOnLink ? "" : undefined} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary
        onClick={(e) => {
          if (dirty && open) e.preventDefault();
        }}
      >
        {typeof title === "string" ? <h3>{title}</h3> : title}
        <span className={`st-fold-st${dirty ? "" : tone ? ` ${tone}` : ""}`}>{dirty ? "Unsaved changes" : status}</span>
        <Icon icon={ChevronDown} />
      </summary>
      <div className="st-fold-in">{children}</div>
    </details>
  );
}

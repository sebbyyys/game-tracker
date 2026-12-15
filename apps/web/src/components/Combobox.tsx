import { Check, ChevronDown } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { PopupList } from "./PopupList.tsx";
import { Icon } from "./ui.tsx";

/**
 * Text input with a list of suggestions that looks and behaves like a select, but keeps free text
 * (a value that is not in the list stays as typed). Clicking the field or the chevron shows the whole list; typing filters it.
 * The list is a PopupList (top-layer popover, works inside a modal <dialog>).
 */
export function Combobox({
  id,
  value,
  onChange,
  options,
  placeholder,
  onBlur,
  onKeyDown,
  blurOnPick,
  className = "",
  describedBy,
  invalid,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  options: readonly string[];
  placeholder?: string;
  onBlur?: () => void;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  /** Blur the field after a pick (so a commit-on-blur editor saves it). */
  blurOnPick?: boolean;
  className?: string;
  describedBy?: string;
  invalid?: boolean;
}) {
  const listId = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [filtering, setFiltering] = useState(false); // false = show everything until the user types
  const [active, setActive] = useState(-1);

  const q = value.trim().toLowerCase();
  const shown = filtering && q ? options.filter((o) => o.toLowerCase().includes(q)) : options;
  const optId = (i: number) => `${listId}-o${i}`;

  const show = useCallback(() => {
    setOpen(true);
    setFiltering(false);
    const i = options.findIndex((o) => o.toLowerCase() === value.trim().toLowerCase());
    setActive(i);
  }, [options, value]);
  const close = useCallback(() => {
    setOpen(false);
    setActive(-1);
  }, []);
  const pick = (v: string) => {
    onChange(v);
    close();
    if (blurOnPick) input.current?.blur();
    else input.current?.focus();
  };

  useEffect(() => {
    if (open && active >= 0) document.getElementById(optId(active))?.scrollIntoView({ block: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, open]);

  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    const n = shown.length;
    switch (e.key) {
      case "ArrowDown":
      case "ArrowUp": {
        e.preventDefault();
        if (!open) return show();
        if (!n) return;
        const d = e.key === "ArrowDown" ? 1 : -1;
        setActive(active < 0 ? (d === 1 ? 0 : n - 1) : (active + d + n) % n);
        return;
      }
      case "Home":
      case "End":
        if (open && n && active >= 0) {
          e.preventDefault();
          setActive(e.key === "Home" ? 0 : n - 1);
          return;
        }
        break;
      case "Enter":
        if (open && active >= 0 && shown[active] !== undefined) {
          e.preventDefault();
          return pick(shown[active]!);
        }
        break;
      case "Escape":
        if (open) {
          e.preventDefault();
          e.stopPropagation();
          e.nativeEvent.stopImmediatePropagation();
          return close();
        }
        break;
      case "Tab":
        close();
        break;
    }
    onKeyDown?.(e);
  };

  return (
    <div className={`cbx${open ? " open" : ""}`} ref={wrap}>
      <input
        ref={input}
        id={id}
        className={`inp cbx-inp ${className}`.trim()}
        role="combobox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? optId(active) : undefined}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        autoComplete="off"
        value={value}
        placeholder={placeholder}
        onChange={(e) => {
          onChange(e.target.value);
          setFiltering(true);
          setActive(-1);
          setOpen(true);
        }}
        onClick={() => (open ? undefined : show())}
        onKeyDown={key}
        onBlur={(e) => {
          if (list.current?.contains(e.relatedTarget as Node)) return;
          close();
          onBlur?.();
        }}
      />
      <button
        type="button"
        className="cbx-btn"
        tabIndex={-1}
        aria-label="Show options"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          input.current?.focus();
          if (open) close();
          else show();
        }}
      >
        <Icon icon={ChevronDown} />
      </button>
      {open ? (
        <PopupList anchor={wrap} listRef={list} id={listId} label="Options" onClose={close} layoutKey={shown.length}>
          {shown.length ? (
            shown.map((o, i) => {
              const sel = o.toLowerCase() === value.trim().toLowerCase();
              return (
                <div key={o} id={optId(i)} role="option" aria-selected={sel} className={`opt cbx-opt${i === active ? " act" : ""}`} onClick={() => pick(o)} onMouseMove={() => active !== i && setActive(i)}>
                  <span className="cbx-t">{o}</span>
                  {sel ? <Icon icon={Check} className="cbx-ck" /> : null}
                </div>
              );
            })
          ) : (
            <div className="cbx-none">No match. Your text is kept as typed.</div>
          )}
        </PopupList>
      ) : null}
    </div>
  );
}

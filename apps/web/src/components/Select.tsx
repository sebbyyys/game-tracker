import { Check } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { PopupList } from "./PopupList.tsx";
import { Icon } from "./ui.tsx";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
  /** How many rows a filter choice would give: shown quietly in the list, not in the closed field. */
  count?: number;
}

/**
 * A select that opens an app-styled list instead of the OS one. Closed, it looks like `.sel` (the chevron comes from that class).
 * Same value API as a native select: `value` and `onChange(value)`. Keyboard: Enter, Space or the arrows open it, arrows/Home/End move,
 * typing jumps to a label, Enter/Space picks, Escape closes the list only (not the dialog around it), Tab closes it.
 * Closed, typing a label picks it straight away (like a native select). Label it with <label htmlFor={id}> or aria-label.
 */
export function Select({
  id,
  value,
  onChange,
  options,
  className = "",
  disabled,
  name,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  fit = "match",
  onClick,
}: {
  id?: string;
  value: string;
  onChange: (v: string) => void;
  options: readonly SelectOption[];
  /** Extra classes next to `sel` (sizes such as `sm`, or a layout class). */
  className?: string;
  disabled?: boolean;
  /** Adds a hidden input, so a surrounding <form> reads the value through FormData. */
  name?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  /** "min": the list may be wider than the field when labels are long. */
  fit?: "match" | "min";
  onClick?: (e: MouseEvent<HTMLButtonElement>) => void;
}) {
  const auto = useId();
  const listId = `${auto}-l`;
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: "", at: 0 });
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  const optId = (i: number) => `${auto}-o${i}`;
  const sel = options.findIndex((o) => o.value === value);
  const shownLabel = sel >= 0 ? options[sel]!.label : "";

  const close = useCallback(() => {
    setOpen(false);
    setActive(-1);
  }, []);
  const show = () => {
    if (disabled) return;
    setOpen(true);
    setActive(sel >= 0 && !options[sel]!.disabled ? sel : options.findIndex((o) => !o.disabled));
  };
  const pick = (i: number) => {
    const o = options[i];
    if (!o || o.disabled) return;
    if (o.value !== value) onChange(o.value);
    close();
    btn.current?.focus();
  };
  /** Next enabled option from `from` in direction d (no wrap-around at the ends, except when searching). */
  const step = (from: number, d: 1 | -1) => {
    for (let i = from + d; i >= 0 && i < options.length; i += d) if (!options[i]!.disabled) return i;
    return from;
  };
  const search = (ch: string, from: number) => {
    const t = typed.current;
    const now = Date.now();
    t.text = now - t.at > 700 ? ch : t.text + ch;
    t.at = now;
    const q = t.text.toLowerCase();
    // Repeating one letter cycles through the options that start with it.
    const cycle = [...q].every((c) => c === q[0]);
    const start = q.length === 1 || cycle ? from + 1 : from;
    const key = cycle ? q[0]! : q;
    for (let k = 0; k < options.length; k++) {
      const i = (start + k) % options.length;
      const o = options[i]!;
      if (!o.disabled && o.label.toLowerCase().startsWith(key)) return i;
    }
    return -1;
  };

  // Keep the active row visible inside the list (scrolls the list only, never the page).
  useEffect(() => {
    if (!open || active < 0) return;
    const el = document.getElementById(optId(active));
    const box = list.current;
    if (!el || !box) return;
    if (el.offsetTop < box.scrollTop) box.scrollTop = el.offsetTop - 4;
    else if (el.offsetTop + el.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = el.offsetTop + el.offsetHeight - box.clientHeight + 4;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, open]);

  const key = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    const n = options.length;
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && e.key !== " ") {
      const i = search(e.key, open ? active : sel);
      if (i >= 0) {
        e.preventDefault();
        if (open) setActive(i);
        else if (options[i]!.value !== value) onChange(options[i]!.value);
      }
      return;
    }
    switch (e.key) {
      case "ArrowDown":
      case "ArrowUp":
        e.preventDefault();
        if (!open) return show();
        setActive(active < 0 ? (e.key === "ArrowDown" ? step(-1, 1) : step(n, -1)) : step(active, e.key === "ArrowDown" ? 1 : -1));
        return;
      case "Home":
      case "End":
        if (open) {
          e.preventDefault();
          setActive(e.key === "Home" ? step(-1, 1) : step(n, -1));
        }
        return;
      case "Enter":
      case " ":
        e.preventDefault();
        if (!open) return show();
        return active >= 0 ? pick(active) : close();
      case "Escape":
        if (open) {
          e.preventDefault();
          e.stopPropagation();
          e.nativeEvent.stopImmediatePropagation();
          close();
        }
        return;
      case "Tab":
        close();
    }
  };

  const name0 = ariaLabel ?? btn.current?.labels?.[0]?.textContent?.trim();
  const label = name0 ? `${name0} options` : "Options";

  return (
    <>
      <button
        ref={btn}
        id={id}
        type="button"
        className={`sel sel-btn ${className}`.trim()}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? optId(active) : undefined}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        disabled={disabled}
        onClick={(e) => {
          onClick?.(e);
          if (open) close();
          else show();
        }}
        onKeyDown={key}
        onBlur={(e) => {
          if (!list.current?.contains(e.relatedTarget as Node)) close();
        }}
      >
        <span className="sel-t">{shownLabel}</span>
      </button>
      {name ? <input type="hidden" name={name} value={value} /> : null}
      {open ? (
        <PopupList anchor={btn} listRef={list} id={listId} label={label} fit={fit} onClose={close} layoutKey={options.length}>
          {options.map((o, i) => (
            <div
              key={o.value}
              id={optId(i)}
              role="option"
              aria-selected={i === sel}
              aria-disabled={o.disabled || undefined}
              className={`opt cbx-opt${i === active ? " act" : ""}${o.disabled ? " dis" : ""}${o.count === 0 ? " is-zero" : ""}`}
              onClick={() => pick(i)}
              onMouseMove={() => !o.disabled && active !== i && setActive(i)}
            >
              <span className="cbx-t">{o.label}</span>
              {o.count === undefined ? null : <span className="cbx-n">{o.count}</span>}
              {i === sel ? <Icon icon={Check} className="cbx-ck" /> : null}
            </div>
          ))}
        </PopupList>
      ) : null}
    </>
  );
}

/** Options for a plain list of strings (value = label). */
export const strOptions = (xs: readonly string[]): SelectOption[] => xs.map((x) => ({ value: x, label: x }));

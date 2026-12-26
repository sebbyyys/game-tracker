import { X } from "lucide-react";
import { useCallback, useId, useRef, useState, type KeyboardEvent } from "react";
import { PopupList } from "../PopupList.tsx";
import { Icon } from "../ui.tsx";
import "../../styles/tags.css";

/**
 * A field of chips with suggestions, used for tags and for names. Enter or a comma adds what is typed (leaving the field does
 * too), Backspace on an empty box removes the last. The list is the caller's: `onChange` gets the whole new one.
 */
export function ChipInput({
  id,
  label,
  list,
  keyOf,
  known,
  onChange,
  maxLength,
  max,
  chipsLabel,
  removeLabel,
  suggestionsLabel,
  placeholder,
  hint,
  error,
  className = "field span2",
}: {
  id: string;
  label: string;
  list: string[];
  /** Case-insensitive identity of a chip. */
  keyOf: (s: string) => string;
  /** What to suggest, best first; the chips already there are left out. */
  known: readonly string[];
  onChange: (next: string[]) => unknown;
  maxLength: number;
  /** The most chips the field takes. */
  max: number;
  chipsLabel: string;
  removeLabel: (chip: string) => string;
  suggestionsLabel: string;
  placeholder: string;
  hint: string;
  error: string | null;
  className?: string;
}) {
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const sug = useRef<HTMLDivElement>(null);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const closeSug = useCallback(() => {
    setOpen(false);
    setActive(-1);
  }, []);

  const commit = (parts: string[]) => {
    const add = parts.map((p) => p.trim()).filter(Boolean);
    if (add.length) void onChange([...list, ...add]);
  };

  const onText = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value;
    const t = (e.nativeEvent as InputEvent).inputType;
    // Picking a suggestion from the browser's list replaces the text in one go.
    if ((t === undefined || t === "insertReplacementText") && known.includes(v)) {
      setText("");
      return commit([v]);
    }
    setOpen(true);
    setActive(-1);
    if (v.includes(",")) {
      const parts = v.split(",");
      setText(parts.pop() ?? "");
      return commit(parts);
    }
    setText(v);
  };

  const pick = (name: string) => {
    setText("");
    closeSug();
    commit([name]);
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const n = shown.length;
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && n) {
      e.preventDefault();
      if (!showList) return setOpen(true);
      setActive(active < 0 ? (e.key === "ArrowDown" ? 0 : n - 1) : (active + (e.key === "ArrowDown" ? 1 : -1) + n) % n);
    } else if (e.key === "Escape" && showList) {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation();
      closeSug();
    } else if (e.key === "Enter" && showList && active >= 0 && shown[active]) {
      e.preventDefault();
      pick(shown[active]!);
    } else if (e.key === "Enter") {
      e.preventDefault();
      setText("");
      closeSug();
      commit([text]);
    } else if (e.key === "Tab") {
      closeSug();
    } else if (e.key === "Backspace" && text === "" && list.length) {
      e.preventDefault();
      void onChange(list.slice(0, -1));
    }
  };

  const suggestions = known.filter((k) => !list.some((t) => keyOf(t) === keyOf(k)));
  const needle = text.trim().toLowerCase();
  const shown = needle ? suggestions.filter((k) => k.toLowerCase().includes(needle)) : suggestions;
  const showList = open && shown.length > 0 && !input.current?.disabled;
  return (
    <div className={className}>
      <label htmlFor={id}>{label}</label>
      <div ref={box} className={`tg-edit${error ? " bad" : ""}`} onClick={(e) => e.target === e.currentTarget && input.current?.focus()}>
        <ul className="tg-chips" aria-label={chipsLabel}>
          {list.map((t) => (
            <li className="tg" key={keyOf(t)}>
              <span>{t}</span>
              <button type="button" className="tg-x" aria-label={removeLabel(t)} onClick={() => void onChange(list.filter((x) => x !== t))}>
                <Icon icon={X} />
              </button>
            </li>
          ))}
        </ul>
        <input
          ref={input}
          id={id}
          role="combobox"
          aria-expanded={showList}
          aria-autocomplete="list"
          aria-controls={showList ? listId : undefined}
          aria-activedescendant={showList && active >= 0 ? `${listId}-o${active}` : undefined}
          value={text}
          maxLength={maxLength + 1}
          placeholder={list.length ? "" : placeholder}
          autoComplete="off"
          aria-describedby={`${id}-h`}
          aria-invalid={error ? true : undefined}
          disabled={list.length >= max}
          onChange={onText}
          onKeyDown={onKey}
          onFocus={() => text.trim() && setOpen(true)}
          onBlur={(e) => {
            if (sug.current?.contains(e.relatedTarget as Node)) return;
            closeSug();
            if (text.trim()) {
              const t = text;
              setText("");
              commit([t]);
            }
          }}
        />
      </div>
      {showList ? (
        <PopupList anchor={box} listRef={sug} id={listId} label={suggestionsLabel} onClose={closeSug} layoutKey={shown.length}>
          {shown.map((k, i) => (
            <div key={k} id={`${listId}-o${i}`} role="option" aria-selected={i === active} className={`opt cbx-opt${i === active ? " act" : ""}`} onClick={() => pick(k)} onMouseMove={() => active !== i && setActive(i)}>
              <span className="cbx-t">{k}</span>
            </div>
          ))}
        </PopupList>
      ) : null}
      <span id={`${id}-h`} className={`hint${error ? " bad" : ""}`} aria-live="polite">
        {hint}
      </span>
    </div>
  );
}

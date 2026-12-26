import { X, type LucideIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Menu } from "../Menu.tsx";
import { Icon } from "../ui.tsx";
import "../../styles/tags.css";

export type Opt = { name: string; count: number };

const toggle = (sel: string[], name: string, on: boolean, keyOf: (s: string) => string) => (on ? [...sel, name] : sel.filter((s) => keyOf(s) !== keyOf(name)));

/** Selected names that no row has any more are still listed so they can be switched off. */
export function withSelected(options: Opt[], selected: string[], keyOf: (s: string) => string): Opt[] {
  const have = new Set(options.map((o) => keyOf(o.name)));
  return [...options, ...selected.filter((s) => !have.has(keyOf(s))).map((name) => ({ name, count: 0 }))];
}

/** A toolbar filter: a button with a checklist menu, plus a removable chip for what is picked. */
export function PickFilter({ options, selected, onChange, className = "", icon, word, menuLabel, keyOf }: { options: Opt[]; selected: string[]; onChange: (v: string[]) => void; className?: string; icon: LucideIcon; word: string; menuLabel: string; keyOf: (s: string) => string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  if (options.length === 0 && selected.length === 0) return null;
  const all = withSelected(options, selected, keyOf);
  const on = new Set(selected.map(keyOf));
  return (
    <span className={`tg-filter ${className}`}>
      <button ref={ref} type="button" className="btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon icon={icon} />
        {word}
        {selected.length ? ` (${selected.length})` : ""}
      </button>
      <Menu anchor={ref.current} open={open} onClose={() => setOpen(false)} label={menuLabel}>
        <div className="mh">Show games with any of</div>
        <div className="tg-menu-list">
          {all.map((o) => (
            <label key={keyOf(o.name)} className={`opt${o.count === 0 ? " is-zero" : ""}`}>
              <input type="checkbox" className="cb" checked={on.has(keyOf(o.name))} onChange={(e) => onChange(toggle(selected, o.name, e.target.checked, keyOf))} />
              {o.name}
              <span className="ct2">{o.count}</span>
            </label>
          ))}
        </div>
        <div className="mf">
          <button type="button" className="btn ghost" onClick={() => onChange([])} disabled={!selected.length}>
            Clear
          </button>
          <button type="button" className="btn" onClick={() => setOpen(false)}>
            Done
          </button>
        </div>
      </Menu>
      {selected.length ? (
        <span className="fchip">
          {word}: <b>{selected.join(", ")}</b>
          <button type="button" aria-label={`Remove ${word} filter`} onClick={() => onChange([])}>
            <Icon icon={X} size={13} />
          </button>
        </span>
      ) : null}
    </span>
  );
}

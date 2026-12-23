import { tagKey } from "@gt/core";
import { Tag, X } from "lucide-react";
import { useRef, useState } from "react";
import { Menu } from "../Menu.tsx";
import { Icon } from "../ui.tsx";
import "../../styles/tags.css";

type Opt = { name: string; count: number };

const toggle = (sel: string[], name: string, on: boolean) => (on ? [...sel, name] : sel.filter((s) => tagKey(s) !== tagKey(name)));

/** Selected tags that no row has any more are still listed so they can be switched off. */
function withSelected(options: Opt[], selected: string[]): Opt[] {
  const have = new Set(options.map((o) => tagKey(o.name)));
  return [...options, ...selected.filter((s) => !have.has(tagKey(s))).map((name) => ({ name, count: 0 }))];
}

/** Toolbar tag filter: a Tags button with a checklist menu, plus a removable chip for the active selection. */
export function TagFilter({ options, selected, onChange, className = "" }: { options: Opt[]; selected: string[]; onChange: (v: string[]) => void; className?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  if (options.length === 0 && selected.length === 0) return null;
  const all = withSelected(options, selected);
  const on = new Set(selected.map(tagKey));
  return (
    <span className={`tg-filter ${className}`}>
      <button ref={ref} type="button" className="btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon icon={Tag} />
        Tags{selected.length ? ` (${selected.length})` : ""}
      </button>
      <Menu anchor={ref.current} open={open} onClose={() => setOpen(false)} label="Filter by tag">
        <div className="mh">Show games with any of</div>
        <div className="tg-menu-list">
          {all.map((o) => (
            <label key={tagKey(o.name)} className={`opt${o.count === 0 ? " is-zero" : ""}`}>
              <input type="checkbox" className="cb" checked={on.has(tagKey(o.name))} onChange={(e) => onChange(toggle(selected, o.name, e.target.checked))} />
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
          Tags: <b>{selected.join(", ")}</b>
          <button type="button" aria-label="Remove Tags filter" onClick={() => onChange([])}>
            <Icon icon={X} size={13} />
          </button>
        </span>
      ) : null}
    </span>
  );
}

/** The same filter as a group of pills for the phone filter sheet. */
export function TagFilterGroup({ options, selected, onChange }: { options: Opt[]; selected: string[]; onChange: (v: string[]) => void }) {
  if (options.length === 0 && selected.length === 0) return null;
  const on = new Set(selected.map(tagKey));
  return (
    <fieldset className="fs-group">
      <legend>Tags</legend>
      <div className="fs-opts">
        {withSelected(options, selected).map((o) => (
          <label key={tagKey(o.name)} className={`fs-opt${on.has(tagKey(o.name)) ? " on" : ""}${o.count === 0 ? " is-zero" : ""}`}>
            <input type="checkbox" checked={on.has(tagKey(o.name))} onChange={(e) => onChange(toggle(selected, o.name, e.target.checked))} />
            {o.name}
            <span className="ct2">{o.count}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

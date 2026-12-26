import { tagKey } from "@gt/core";
import { Tag } from "lucide-react";
import { PickFilter, withSelected, type Opt } from "./PickFilter.tsx";
import "../../styles/tags.css";

/** Toolbar tag filter: a Tags button with a checklist menu, plus a removable chip for the active selection. */
export function TagFilter(props: { options: Opt[]; selected: string[]; onChange: (v: string[]) => void; className?: string }) {
  return <PickFilter {...props} icon={Tag} word="Tags" menuLabel="Filter by tag" keyOf={tagKey} />;
}

/** The same filter as a group of pills for the phone filter sheet. */
export function TagFilterGroup({ options, selected, onChange }: { options: Opt[]; selected: string[]; onChange: (v: string[]) => void }) {
  if (options.length === 0 && selected.length === 0) return null;
  const on = new Set(selected.map(tagKey));
  const toggle = (name: string, checked: boolean) => (checked ? [...selected, name] : selected.filter((t) => tagKey(t) !== tagKey(name)));
  return (
    <fieldset className="fs-group">
      <legend>Tags</legend>
      <div className="fs-opts">
        {withSelected(options, selected, tagKey).map((o) => (
          <label key={tagKey(o.name)} className={`fs-opt${on.has(tagKey(o.name)) ? " on" : ""}${o.count === 0 ? " is-zero" : ""}`}>
            <input type="checkbox" checked={on.has(tagKey(o.name))} onChange={(e) => onChange(toggle(o.name, e.target.checked))} />
            {o.name}
            <span className="ct2">{o.count}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

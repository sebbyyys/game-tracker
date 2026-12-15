import { ArrowDown, ArrowUp } from "lucide-react";
import { Icon } from "../ui.tsx";
import type { SortState } from "./types.ts";
import "../../styles/views.css";
import { Select } from "../Select.tsx";

export interface SortOption {
  id: string;
  label: string;
  /** Direction when the field is first picked (numbers usually start high to low). */
  defaultDesc?: boolean;
}

/** "Sort by" select plus an ascending / descending button. Controlled: pass the same state the table headers use. */
export function SortControl({
  options,
  sort,
  onChange,
  defaultLabel = "Default order",
  className = "",
}: {
  options: SortOption[];
  sort: SortState | undefined;
  onChange: (s: SortState | undefined) => void;
  defaultLabel?: string;
  className?: string;
}) {
  return (
    <div className={`sortc ${className}`}>
      <label className="sortc-f">
        <span>Sort by</span>
        <Select
          aria-label="Sort by"
          fit="min"
          value={sort?.id ?? ""}
          onChange={(v) => {
            const o = options.find((x) => x.id === v);
            onChange(o ? { id: o.id, desc: o.defaultDesc ?? false } : undefined);
          }}
          options={[{ value: "", label: defaultLabel }, ...options.map((o) => ({ value: o.id, label: o.label }))]}
        />
      </label>
      {sort ? (
        <button
          type="button"
          className="ibtn2 sortc-dir"
          aria-label={sort.desc ? "Sorted descending, switch to ascending" : "Sorted ascending, switch to descending"}
          title={sort.desc ? "Descending" : "Ascending"}
          onClick={() => onChange({ ...sort, desc: !sort.desc })}
        >
          <Icon icon={sort.desc ? ArrowDown : ArrowUp} />
        </button>
      ) : null}
    </div>
  );
}

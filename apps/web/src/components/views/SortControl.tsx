import { ArrowDown, ArrowUp } from "lucide-react";
import type { ChangeEvent } from "react";
import { Icon } from "../ui.tsx";
import type { SortState } from "./types.ts";
import "../../styles/views.css";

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
        <select
          aria-label="Sort by"
          value={sort?.id ?? ""}
          onChange={(e: ChangeEvent<HTMLSelectElement>) => {
            const o = options.find((x) => x.id === e.target.value);
            onChange(o ? { id: o.id, desc: o.defaultDesc ?? false } : undefined);
          }}
        >
          <option value="">{defaultLabel}</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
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

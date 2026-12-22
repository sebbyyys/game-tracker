import type { SortOption } from "../../views/SortControl.tsx";
import type { SortState } from "../../views/types.ts";

export interface SortPreset {
  label: string;
  sort: SortState;
}

/**
 * The order of a shelf or wall as a few buttons. It is the table's own sort: an order picked there shows as one more
 * button, pressed, which turns it the other way round. With no sort at all the first preset counts as chosen.
 */
export function SortSeg({ presets, sort, setSort, options, label }: { presets: SortPreset[]; sort: SortState | undefined; setSort: (s: SortState) => void; options: SortOption[]; label: string }) {
  const same = (s: SortState) => sort?.id === s.id && sort.desc === s.desc;
  const other = sort && !presets.some((p) => same(p.sort)) ? options.find((o) => o.id === sort.id) : undefined;
  return (
    <div className="seg-ctl lg hh-sortseg" role="group" aria-label={label}>
      {presets.map((p, i) => (
        <button key={p.label} type="button" aria-pressed={sort ? same(p.sort) : i === 0} onClick={() => setSort(p.sort)}>
          {p.label}
        </button>
      ))}
      {other && sort ? (
        <button type="button" aria-pressed="true" onClick={() => setSort({ ...sort, desc: !sort.desc })}>
          {other.label} {sort.desc ? "↓" : "↑"}
        </button>
      ) : null}
    </div>
  );
}

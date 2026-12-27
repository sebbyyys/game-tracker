import type { TableContext } from "../DataTable.tsx";
import { TagFilterGroup } from "../tags/TagFilter.tsx";
import { KindSeg } from "./OngoingBits.tsx";
import type { Kind } from "../../lib/ongoing.ts";
import type { Row } from "./cells.tsx";

/** Which games the list is made of. Wishlist games are in the backlog too (not owned), so they show under All. */
export type Own = "all" | "owned";
/** How many games each choice would show. */
export type Choices = { own: Record<Own, number>; kind: Record<Kind, number>; tags: { name: string; count: number }[] };

/** The order the column facets are listed in; any other comes after. */
const FACET_ORDER = ["priority", "platform", "length", "title", "linux"];
const place = (id: string) => (FACET_ORDER.indexOf(id) + 1 || FACET_ORDER.length + 1);

export interface FilterProps {
  ctx: TableContext<Row>;
  /** Undefined while loading. */
  choices?: Choices;
  own: Own;
  setOwn: (o: Own) => void;
  kind: Kind;
  setKind: (k: Kind) => void;
  tagOpts: { name: string; count: number }[];
  tagSel: string[];
  setTagSel: (v: string[]) => void;
}

/** Every filter in one place: the panel under the bar on a wide screen, the sheet on a phone. */
export function BacklogFilters({ ctx, choices, own, setOwn, kind, setKind, tagOpts, tagSel, setTagSel }: FilterProps) {
  const opts: [Own, string][] = [
    ["owned", "Owned"],
    ["all", "All"],
  ];
  return (
    <div className="bx-f">
      <div className="bx-fg">
        <span className="bx-l" aria-hidden="true">
          Games
        </span>
        <div className="seg-ctl lg own-seg" role="group" aria-label="Show owned or wishlist games">
          {opts.map(([k, l]) => (
            <button key={k} type="button" data-k={k} className={choices?.own[k] === 0 ? "is-zero" : undefined} aria-pressed={own === k} onClick={() => setOwn(k)}>
              {l}
              {choices ? <span className="sc">{choices.own[k]}</span> : null}
            </button>
          ))}
        </div>
      </div>
      <div className="bx-fg">
        <span className="bx-l" aria-hidden="true">
          Kind
        </span>
        <KindSeg kind={kind} setKind={setKind} counts={choices?.kind} />
      </div>
      <TagFilterGroup options={choices?.tags ?? tagOpts} selected={tagSel} onChange={setTagSel} />
      {[...ctx.facets]
        .sort((a, b) => place(a.id) - place(b.id))
        .map((f) => {
          const on = ctx.filters[f.id] ?? [];
          return (
            <fieldset key={f.id} className="fs-group">
              <legend>{f.name}</legend>
              <div className="fs-opts">
                {f.options.map(([v, n]) => (
                  <label key={v} className={`fs-opt${on.includes(v) ? " on" : ""}${n === 0 ? " is-zero" : ""}`}>
                    <input type="checkbox" checked={on.includes(v)} onChange={(e) => ctx.setFilter(f.id, e.target.checked ? [...on, v] : on.filter((x) => x !== v))} />
                    {f.label ? f.label(v) : v}
                    <span className="ct2">{n}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          );
        })}
    </div>
  );
}

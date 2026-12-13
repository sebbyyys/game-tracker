import { tagKey } from "@gt/core";
import { useMemo } from "react";
import "../../styles/tags.css";

/** A game's tags as small neutral chips for table rows; the rest collapse into "+n". */
export function TagChips({ tags, max = 3 }: { tags: readonly string[] | undefined; max?: number }) {
  const list = tags ?? [];
  const shown = list.slice(0, max);
  const rest = list.slice(max);
  const label = useMemo(() => list.join(", "), [list]);
  if (list.length === 0) return <span className="tg-none">—</span>;
  return (
    <span className="tg-list" title={label}>
      {shown.map((t) => (
        <span className="tg" key={tagKey(t)}>
          <span>{t}</span>
        </span>
      ))}
      {rest.length ? (
        <span className="tg more" title={rest.join(", ")}>
          +{rest.length}
        </span>
      ) : null}
    </span>
  );
}

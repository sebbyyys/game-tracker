import { Check } from "lucide-react";
import { formatPercent } from "@gt/core";
import { useGameDrawer } from "../../router.tsx";
import { Icon, Panel } from "../ui.tsx";
import type { AchievementSummaryRow } from "../../lib/types.ts";

export function GameSummaryList({ rows }: { rows: AchievementSummaryRow[] }) {
  const drawer = useGameDrawer();
  if (rows.length === 0) return null;
  return (
    <Panel title="By game" hue="goal" aside={`${rows.length} ${rows.length === 1 ? "game" : "games"}`}>
      <ul className="ach-games">
        {rows.map((r) => (
          <li key={r.gameId}>
            <button type="button" className="rowlink ttl" onClick={() => drawer.open(r.gameId)}>
              {r.title}
            </button>
            <span className="ach-bar" role="progressbar" aria-label={`${r.title} progress`} aria-valuenow={Math.round((r.pct ?? 0) * 100)} aria-valuemin={0} aria-valuemax={100}>
              <i style={{ width: `${Math.round((r.pct ?? 0) * 100)}%` }} />
            </span>
            <span className="num ach-frac">
              {r.unlocked} / {r.total}
            </span>
            <span className="num sub2 ach-pct">{formatPercent(r.pct)}</span>
            <span className="ach-flags">
              {r.complete ? (
                <span className="lenw">
                  <Icon icon={Check} style={{ color: "var(--h-done)" }} />
                  complete
                </span>
              ) : null}
              {r.rareCount > 0 ? <span className="muted">{r.rareCount} rare</span> : null}
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

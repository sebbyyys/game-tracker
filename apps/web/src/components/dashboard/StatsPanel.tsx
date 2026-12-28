import type { ReactNode } from "react";
import { Panel } from "../ui.tsx";
import { useTabs } from "./useTabs.ts";
import "../../styles/dash-stats.css";

export const STATS_TABS = [["time", "Time played"], ["finished", "Finished"], ["backlog", "Backlog"], ["genres", "Genres"], ["timeline", "Timeline"]] as const;
export type StatsTab = (typeof STATS_TABS)[number][0];
const IDS = STATS_TABS.map(([k]) => k);

/** One card for the number panels, behind tabs. Each body is the panel that can also be added on its own; only the chosen one loads. */
export function StatsPanel({ bodies }: { bodies: Record<StatsTab, () => ReactNode> }) {
  const { tab, choose, onKey, strip } = useTabs("gt.dashboard.stats.tab", IDS, "stx-t-");
  return (
    <Panel
      className="stx"
      title="Stats"
      actions={
        <div ref={strip} className="seg-ctl lg stx-tabs" role="tablist" aria-label="Stats" onKeyDown={onKey}>
          {STATS_TABS.map(([k, label]) => (
            <button key={k} id={`stx-t-${k}`} type="button" role="tab" aria-selected={tab === k} aria-controls="stx-panel" tabIndex={tab === k ? 0 : -1} onClick={() => choose(k)}>
              {label}
            </button>
          ))}
        </div>
      }
    >
      <div className="stx-body" role="tabpanel" id="stx-panel" data-tab={tab} aria-labelledby={`stx-t-${tab}`}>
        {bodies[tab]()}
      </div>
    </Panel>
  );
}

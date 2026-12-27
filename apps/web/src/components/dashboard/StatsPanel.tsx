import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Panel } from "../ui.tsx";
import "../../styles/dash-stats.css";

export const STATS_TAB_KEY = "gt.dashboard.stats.tab";
export const STATS_TABS = [["time", "Time played"], ["finished", "Finished"], ["backlog", "Backlog"], ["genres", "Genres"], ["timeline", "Timeline"]] as const;
export type StatsTab = (typeof STATS_TABS)[number][0];

export function readStatsTab(): StatsTab {
  try {
    const v = localStorage.getItem(STATS_TAB_KEY);
    return STATS_TABS.find(([k]) => k === v)?.[0] ?? "time";
  } catch {
    return "time";
  }
}

/** One card for the number panels, behind tabs. Each body is the panel that can also be added on its own; only the chosen one loads. */
export function StatsPanel({ bodies }: { bodies: Record<StatsTab, () => ReactNode> }) {
  const [tab, setTab] = useState<StatsTab>(readStatsTab);
  const strip = useRef<HTMLDivElement>(null);
  const choose = (t: StatsTab) => {
    setTab(t);
    try {
      localStorage.setItem(STATS_TAB_KEY, t);
    } catch {
      /* storage full or blocked: the tab still works for this visit */
    }
  };
  const onKey = (e: KeyboardEvent) => {
    const i = STATS_TABS.findIndex(([k]) => k === tab);
    const n = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? STATS_TABS.length - 1 : null;
    if (n == null) return;
    e.preventDefault();
    const next = STATS_TABS[(n + STATS_TABS.length) % STATS_TABS.length]![0];
    choose(next);
    document.getElementById(`stx-t-${next}`)?.focus();
  };
  // On a narrow screen the strip scrolls: keep the chosen tab in it, without moving the page.
  useEffect(() => {
    const el = strip.current;
    const on = document.getElementById(`stx-t-${tab}`);
    if (!el || !on) return;
    const left = on.offsetLeft - el.offsetLeft;
    if (left < el.scrollLeft) el.scrollLeft = left;
    else if (left + on.offsetWidth > el.scrollLeft + el.clientWidth) el.scrollLeft = left + on.offsetWidth - el.clientWidth;
  }, [tab]);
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

import type { ReactNode } from "react";
import { useTabs } from "../../dashboard/useTabs.ts";
import "../../../styles/dash-stats.css";

export interface ConsoleTab {
  id: string;
  label: string;
  body: () => ReactNode;
}

/** One screen for the numbers: named tabs, with L and R shoulder keys that step through them. Only the chosen one loads. */
export function Console({ tabs }: { tabs: ConsoleTab[] }) {
  const { tab: id, choose, step, onKey, strip } = useTabs("gt.dashboard.screen.tab", tabs.map((t) => t.id), "hh-t-");
  const byId = (want: string) => tabs.find((t) => t.id === want)!;
  const tab = byId(id);
  const prev = byId(step(-1));
  const next = byId(step(1));
  return (
    <section className="hh-console" aria-labelledby="hh-con-h">
      <h2 id="hh-con-h" className="vh">Stats</h2>
      <div className="hh-screen hh-con">
        <div className="hh-con-bar">
          <button type="button" className="hh-shoulder" data-side="l" aria-label="Previous screen" title={prev.label} onClick={() => choose(prev.id)}>L</button>
          <div ref={strip} className="hh-con-tabs" role="tablist" aria-label="Stats" onKeyDown={onKey}>
            {tabs.map((t) => (
              <button key={t.id} id={`hh-t-${t.id}`} type="button" role="tab" aria-selected={t.id === tab.id} aria-controls="hh-con-panel" tabIndex={t.id === tab.id ? 0 : -1} onClick={() => choose(t.id)}>
                {t.label}
              </button>
            ))}
          </div>
          <button type="button" className="hh-shoulder" data-side="r" aria-label="Next screen" title={next.label} onClick={() => choose(next.id)}>R</button>
        </div>
        <div className="hh-con-view stx-body" role="tabpanel" id="hh-con-panel" data-tab={tab.id} aria-labelledby={`hh-t-${tab.id}`}>
          {tab.body()}
        </div>
      </div>
    </section>
  );
}

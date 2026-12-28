import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import "../../../styles/dash-stats.css";

const TAB_KEY = "gt.dashboard.screen.tab";

export interface ConsoleTab {
  id: string;
  label: string;
  body: () => ReactNode;
}

function read(): string | null {
  try {
    return localStorage.getItem(TAB_KEY);
  } catch {
    return null;
  }
}

/** One screen for the numbers: named tabs, with L and R shoulder keys that step through them. Only the chosen one loads. */
export function Console({ tabs }: { tabs: ConsoleTab[] }) {
  const [want, setWant] = useState(read);
  const strip = useRef<HTMLDivElement>(null);
  const at = Math.max(0, tabs.findIndex((t) => t.id === want));
  const tab = tabs[at]!;
  const to = (i: number) => tabs[(i + tabs.length) % tabs.length]!;
  const choose = (id: string) => {
    setWant(id);
    try {
      localStorage.setItem(TAB_KEY, id);
    } catch {
      /* storage full or blocked: the tab still works for this visit */
    }
  };
  const onKey = (e: KeyboardEvent) => {
    const n = e.key === "ArrowRight" ? at + 1 : e.key === "ArrowLeft" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null;
    if (n == null) return;
    e.preventDefault();
    const next = to(n).id;
    choose(next);
    document.getElementById(`hh-t-${next}`)?.focus();
  };
  // On a narrow screen the names scroll: keep the chosen one in view, without moving the page.
  useEffect(() => {
    const el = strip.current;
    const on = document.getElementById(`hh-t-${tab.id}`);
    if (!el || !on) return;
    const left = on.offsetLeft - el.offsetLeft;
    if (left < el.scrollLeft) el.scrollLeft = left;
    else if (left + on.offsetWidth > el.scrollLeft + el.clientWidth) el.scrollLeft = left + on.offsetWidth - el.clientWidth;
  }, [tab.id]);
  return (
    <section className="hh-console" aria-labelledby="hh-con-h">
      <h2 id="hh-con-h" className="vh">Stats</h2>
      <div className="hh-screen hh-con">
        <div className="hh-con-bar">
          <button type="button" className="hh-shoulder" data-side="l" aria-label="L: previous tab" title={to(at - 1).label} onClick={() => choose(to(at - 1).id)}>L</button>
          <div ref={strip} className="hh-con-tabs" role="tablist" aria-label="Stats" onKeyDown={onKey}>
            {tabs.map((t) => (
              <button key={t.id} id={`hh-t-${t.id}`} type="button" role="tab" aria-selected={t.id === tab.id} aria-controls="hh-con-panel" tabIndex={t.id === tab.id ? 0 : -1} onClick={() => choose(t.id)}>
                {t.label}
              </button>
            ))}
          </div>
          <button type="button" className="hh-shoulder" data-side="r" aria-label="R: next tab" title={to(at + 1).label} onClick={() => choose(to(at + 1).id)}>R</button>
        </div>
        <div className="hh-con-view stx-body" role="tabpanel" id="hh-con-panel" data-tab={tab.id} aria-labelledby={`hh-t-${tab.id}`}>
          {tab.body()}
        </div>
      </div>
    </section>
  );
}

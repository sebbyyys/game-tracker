import { useEffect, useId, useState } from "react";
import { NoMatches } from "../components/NoMatches.tsx";
import { PageHead, Panel } from "../components/ui.tsx";
import { filterWhatsNew, markWhatsNewSeen, parseWhatsNew, roundsLabel, splitInline } from "../lib/whatsNew.ts";
// Imported only here, so the list stays out of the main bundle.
import list from "../whats-new.md?raw";
import "../styles/whats-new.css";

const DAYS = parseWhatsNew(list);

const longDay = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

function Change({ text }: { text: string }) {
  return (
    <li>
      {splitInline(text).map((p, i) => (p.kind === "bold" ? <strong key={i}>{p.text}</strong> : p.kind === "code" ? <code key={i}>{p.text}</code> : p.text))}
    </li>
  );
}

export function WhatsNewPage() {
  const [q, setQ] = useState("");
  const id = useId();
  useEffect(() => markWhatsNewSeen(), []);
  const days = filterWhatsNew(DAYS, q);
  const found = days.reduce((n, d) => n + d.updates.reduce((m, u) => m + u.changes.length, 0), 0);
  return (
    <>
      <PageHead title="What's new" sub="What has changed in Game Tracker, newest first." />
      <div className="wn">
        <div className="wn-find">
          <label htmlFor={id}>Find a change</label>
          <input id={id} className="inp" type="search" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" data-filter-search />
          <p className="vh" role="status">
            {q.trim() ? `${found} ${found === 1 ? "change" : "changes"} found` : ""}
          </p>
        </div>
        {days.length === 0 ? (
          <Panel>
            <NoMatches onClear={() => setQ("")} />
          </Panel>
        ) : (
          days.map((d) => (
            <Panel key={d.date} title={longDay(d.date)}>
              {d.updates.map((u) => (
                <div key={u.title} className="wn-up">
                  <div className="wn-head">
                    <h3>{u.title}</h3>
                    {u.rounds ? <span className="wn-round">{roundsLabel(u.rounds)}</span> : null}
                  </div>
                  <ul>
                    {u.changes.map((c) => (
                      <Change key={c} text={c} />
                    ))}
                  </ul>
                </div>
              ))}
            </Panel>
          ))
        )}
      </div>
    </>
  );
}

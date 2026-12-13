import { Download, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Icon } from "../ui.tsx";
import { BASE } from "../../lib/api.ts";
import type { ActivityFilter } from "../../lib/types.ts";

export const AREAS: { value: NonNullable<ActivityFilter["area"]>; label: string }[] = [
  { value: "game", label: "Games" },
  { value: "session", label: "Play time" },
  { value: "playthrough", label: "Playthroughs" },
  { value: "completion", label: "Completions" },
  { value: "achievement", label: "Achievements" },
  { value: "lookup", label: "Lookup" },
  { value: "settings", label: "Settings" },
  { value: "import", label: "Imports" },
  { value: "backup", label: "Backups" },
  { value: "undo", label: "Undos" },
];
const SOURCES: { value: NonNullable<ActivityFilter["source"]>; label: string }[] = [
  { value: "ui", label: "You" },
  { value: "api", label: "API (Hermes)" },
  { value: "cli", label: "Imports" },
];

export const hasFilter = (f: ActivityFilter) => Boolean(f.q || f.source || f.area || f.from || f.to);

/** URL of the CSV export for the current filters (session cookie is sent with a plain link). */
export function csvUrl(f: ActivityFilter) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) p.set(k, String(v));
  const qs = p.toString();
  return `${BASE}/api/activity/export.csv${qs ? `?${qs}` : ""}`;
}

/** Filter row. The search box is debounced before it reaches `onChange`. */
export function ActivityFilters({ value, onChange }: { value: ActivityFilter; onChange: (f: ActivityFilter) => void }) {
  const [text, setText] = useState(value.q ?? "");
  useEffect(() => setText(value.q ?? ""), [value.q]);
  useEffect(() => {
    if (text.trim() === (value.q ?? "")) return;
    const t = setTimeout(() => onChange({ ...value, q: text.trim() || undefined }), 300);
    return () => clearTimeout(t);
  }, [text, value, onChange]);

  const set = <K extends keyof ActivityFilter>(k: K, v: ActivityFilter[K] | "") => onChange({ ...value, [k]: v || undefined });
  const active = hasFilter(value) || text !== "";
  return (
    <div className="act-filters" role="search">
      <div className="field act-q">
        <label htmlFor="act-q">Search</label>
        <input id="act-q" className="inp" type="search" placeholder="Game or what happened" value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="act-area">What</label>
        <select id="act-area" className="sel" value={value.area ?? ""} onChange={(e) => set("area", e.target.value as ActivityFilter["area"])}>
          <option value="">Everything</option>
          {AREAS.map((a) => (
            <option key={a.value} value={a.value}>{a.label}</option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="act-source">By</label>
        <select id="act-source" className="sel" value={value.source ?? ""} onChange={(e) => set("source", e.target.value as ActivityFilter["source"])}>
          <option value="">Anyone</option>
          {SOURCES.map((a) => (
            <option key={a.value} value={a.value}>{a.label}</option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="act-from">From</label>
        <input id="act-from" className="inp" type="date" value={value.from ?? ""} max={value.to || undefined} onChange={(e) => set("from", e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="act-to">To</label>
        <input id="act-to" className="inp" type="date" value={value.to ?? ""} min={value.from || undefined} onChange={(e) => set("to", e.target.value)} />
      </div>
      <div className="act-fx">
        {active ? (
          <button type="button" className="btn ghost" onClick={() => { setText(""); onChange({}); }}>
            <Icon icon={X} />Clear filters
          </button>
        ) : null}
        <a className="btn" href={csvUrl(value)} download>
          <Icon icon={Download} />Download CSV
        </a>
      </div>
    </div>
  );
}

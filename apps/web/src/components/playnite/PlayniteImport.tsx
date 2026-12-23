import { useQueryClient } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Download, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { formatDuration } from "@gt/core";
import { GameArt } from "../GameArt.tsx";
import { Icon } from "../ui.tsx";
import { api, BASE } from "../../lib/api.ts";
import { undoActivity, useSettings } from "../../lib/queries.ts";
import { toast } from "../../lib/undo.ts";
import "../../styles/steam.css";
import "../../styles/playnite.css";
import { NoMatches } from "../NoMatches.tsx";
import { applyBody, counts, defaultFilters, defaultSelection, filterRows, isNew, pickable, withKeys, type Filters, type PlatformMode, type PlayniteAction, type PlayniteApplyResult, type PlaynitePreview, type PlayniteRow } from "./review.ts";
import { Select, strOptions } from "../Select.tsx";

const VIRTUAL_OVER = 100;
const ROW = 64;
const ROW_PHONE = 112;
const HOW: Record<string, string> = { steam: "same Steam game", exact: "same title", edition: "same game, other edition" };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const fmtDate = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

function Row({ r, on, h, idx, action, onAction, onPick, style }: { r: PlayniteRow; on: boolean; h: number; idx: number; action: PlayniteAction; onAction: (a: PlayniteAction) => void; onPick: () => void; style?: React.CSSProperties }) {
  const can = pickable(r);
  const choices: { id: PlayniteAction; label: string }[] | null = isNew(r)
    ? r.finishedInPlaynite
      ? [{ id: "backlog", label: "Backlog, played before" }, { id: "completed", label: "Mark as completed" }]
      : r.playingInPlaynite
        ? [{ id: "backlog", label: "Backlog, played before" }, { id: "playing", label: "Now playing" }]
        : null
    : null;
  const tags: string[] = [];
  if (r.status && r.status.toLowerCase() !== "not played") tags.push(`${r.status} in the file`);
  if (r.hidden) tags.push("Hidden in the file");
  return (
    <div className={`pn-row${on ? " on" : ""}${can ? "" : " tracked"}`} data-index={idx} style={{ minHeight: h, ...style }} onClick={can ? onPick : undefined}>
      {can ? <input type="checkbox" className="sv-chk" checked={on} onChange={() => {}} aria-label={`Select ${r.title}`} /> : <span className="sv-chk-pad" aria-hidden="true" />}
      <GameArt game={{ id: -(idx + 1), title: r.title }} w={46} />
      <span className="pn-main">
        <span className="sv-name pn-title">{r.title}</span>
        <span className="pn-meta">
          <span>{r.sources.length ? r.sources.join(", ") : "No library"}</span>
          <span>{r.playtimeMin > 0 ? formatDuration(r.playtimeMin) : "Not played"}</span>
          {r.lastActivity ? <span className="pn-last">Last played {fmtDate(r.lastActivity)}</span> : null}
          {tags.map((t) => <span key={t} className="pn-flag">{t}</span>)}
        </span>
        {r.match ? (
          <span className="pn-match">
            In your tracker{r.match.title !== r.title ? ` as ${r.match.title}` : ""} ({HOW[r.match.how]}).
            {r.fill.length ? ` Will fill in ${r.fill.map((f) => (f === "platform" ? `platform ${r.platform}` : `release year ${r.releaseYear}`)).join(" and ")}.` : ""}
          </span>
        ) : null}
      </span>
      {choices ? (
        <Select className="pn-act" value={action} aria-label={`What to do with ${r.title}`} onClick={(e) => e.stopPropagation()} onChange={(v) => onAction(v as PlayniteAction)} options={choices.map((c) => ({ value: c.id, label: c.label }))} />
      ) : r.match ? <span className="sv-tag">{r.fill.length ? "Fill in" : "In tracker"}</span> : null}
    </div>
  );
}

function Review({ p, platforms, preferred, onDone }: { p: PlaynitePreview; platforms: string[]; preferred: string | null; onDone: (r: PlayniteApplyResult, activityId: number | null) => void }) {
  const [f, setF] = useState<Filters>(defaultFilters);
  const [selected, setSelected] = useState(() => defaultSelection(p.rows));
  const [actions, setActions] = useState<Map<string, PlayniteAction>>(new Map());
  const [mode, setMode] = useState<PlatformMode>(preferred ?? "suggested");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const [phone, setPhone] = useState(() => typeof matchMedia === "function" && matchMedia("(max-width: 760px)").matches);
  useEffect(() => {
    const m = matchMedia("(max-width: 760px)");
    const on = () => setPhone(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  const h = phone ? ROW_PHONE : ROW;
  const rows = useMemo(() => filterRows(p.rows, f), [p.rows, f]);
  const shownPick = useMemo(() => rows.filter(pickable).map((r) => r.key), [rows]);
  const shownOn = shownPick.filter((k) => selected.has(k)).length;
  const virtual = rows.length > VIRTUAL_OVER;
  const virt = useVirtualizer({ count: rows.length, getScrollElement: () => scroller.current, estimateSize: () => h, overscan: 10, enabled: virtual });
  useEffect(() => virt.measure(), [h]); // eslint-disable-line react-hooks/exhaustive-deps
  const c = counts(p.rows, selected);
  const alreadyTracked = p.rows.filter((r) => !pickable(r)).length;
  const completing = p.rows.filter((r) => selected.has(r.key) && isNew(r) && actions.get(r.key) === "completed").length;

  const set = (patch: Partial<Filters>) => {
    setF((o) => ({ ...o, ...patch }));
    scroller.current?.scrollTo({ top: 0 });
  };
  const toggle = (r: PlayniteRow) => setSelected((s) => withKeys(s, [r.key], !s.has(r.key)));
  const item = (i: number, style?: React.CSSProperties) => {
    const r = rows[i]!;
    return <Row key={r.key} r={r} idx={i} h={h} style={style} on={selected.has(r.key)} action={actions.get(r.key) ?? "backlog"} onAction={(a) => setActions((m) => new Map(m).set(r.key, a))} onPick={() => toggle(r)} />;
  };

  const apply = async () => {
    setBusy(true);
    setErr(null);
    try {
      const m = await api<{ result: PlayniteApplyResult; activityId: number | null }>("/api/import/playnite/apply", { method: "POST", json: applyBody(p.rows, selected, actions, mode, preferred) });
      onDone(m.result, m.activityId ?? null);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const chip = (label: string, on: boolean, toggleFn: () => void) => <button type="button" className="chip" aria-pressed={on} onClick={toggleFn}>{label}</button>;

  return (
    <div className="pn-review">
      <p className="pn-summary">
        Read <b>{plural(p.total, "game")}</b> from {plural(p.libraries.length, "library", "libraries")}: {p.libraries.map((l) => `${l.name} ${l.count}`).join(", ")}.
        {" "}{alreadyTracked > 0 ? `${alreadyTracked} ${alreadyTracked === 1 ? "is" : "are"} already in your tracker and left alone.` : ""}
      </p>
      {p.notes.length ? <ul className="pn-notes">{p.notes.map((n) => <li key={n}>{n}</li>)}</ul> : null}
      <details className="pn-cols">
        <summary>Columns read from the file</summary>
        <p className="muted">
          {Object.entries(p.mapped).map(([field, header]) => `${header} as ${field}`).join(", ")}.
          {p.ignored.length ? ` Ignored: ${p.ignored.join(", ")}.` : ""}
        </p>
      </details>

      <div className="sv-tools">
        <div className="field sv-search">
          <label htmlFor="pn-q">Search the file</label>
          <input id="pn-q" type="search" className="inp" value={f.q} onChange={(e) => set({ q: e.target.value })} placeholder="Game name" autoComplete="off" data-filter-search />
        </div>
        <div className="field">
          <label htmlFor="pn-lib">Library</label>
          <Select id="pn-lib" value={f.library} onChange={(v) => set({ library: v })} options={[{ value: "", label: "All libraries" }, ...p.libraries.map((l) => ({ value: l.name, label: `${l.name} (${l.count})` }))]} />
        </div>
        <div className="field">
          <label htmlFor="pn-plat">Platform for added games</label>
          <Select id="pn-plat" value={mode} onChange={setMode} options={[{ value: "suggested", label: "Suggested for each library" }, { value: "", label: "No platform" }, ...strOptions(platforms)]} />
        </div>
      </div>
      {preferred ? (
        <label className="pn-file">
          <input type="checkbox" className="sv-chk" checked={mode === "suggested"} onChange={(e) => setMode(e.target.checked ? "suggested" : preferred)} />
          Use the platforms in the file
        </label>
      ) : null}
      <div className="sv-chips" role="group" aria-label="Filter the list">
        {chip("Already in tracker", f.tracked, () => set({ tracked: !f.tracked }))}
        {chip("Hidden in the file", f.hidden, () => set({ hidden: !f.hidden }))}
      </div>
      <div className="sv-selbar">
        <span className="sv-showing" aria-live="polite">{rows.length} shown, {shownOn} of them selected</span>
        <span className="sv-all">
          <button type="button" className="btn ghost" disabled={shownPick.length === 0} onClick={() => setSelected((s) => withKeys(s, shownPick, true))}>Select all shown</button>
          <button type="button" className="btn ghost" disabled={shownOn === 0} onClick={() => setSelected((s) => withKeys(s, shownPick, false))}>Select none</button>
        </span>
      </div>
      <p className="muted sv-help">Hidden games start unticked. Games the file marks Beaten or Completed are added to the backlog as played before; choose Mark as completed on a row to add a completion dated by its last played date.</p>
      {rows.length === 0 ? (
        // With nothing left to add, "clear" has to show the tracked games too, or the list stays empty.
        <NoMatches onClear={() => set({ ...defaultFilters, tracked: !p.rows.some(pickable) })} />
      ) : (
        <div ref={scroller} className="sv-scroll" role="group" aria-label="Games in the file">
          {virtual ? (
            <div style={{ height: virt.getTotalSize(), position: "relative" }}>
              {virt.getVirtualItems().map((v) => item(v.index, { position: "absolute", top: 0, left: 0, width: "100%", height: v.size, transform: `translateY(${v.start}px)` }))}
            </div>
          ) : (
            rows.map((_, i) => item(i))
          )}
        </div>
      )}
      <div className="sv-apply">
        <span className="sv-sum" aria-live="polite">
          <b>{plural(c.add, "game")} to add</b>
          {c.fill > 0 || completing > 0 ? <span className="muted">{[c.fill > 0 && `Also fill in details on ${c.fill} tracked ${c.fill === 1 ? "game" : "games"}`, completing > 0 && `${completing} marked completed`].filter(Boolean).join(", ")}</span> : null}
        </span>
        {err ? <span className="st-err" role="alert">{err}</span> : null}
        <button type="button" className="btn primary" disabled={busy || c.add + c.fill === 0} onClick={() => void apply()}>{busy ? "Importing…" : c.add > 0 ? `Add ${plural(c.add, "game")}` : "Fill in details"}</button>
      </div>
    </div>
  );
}

/** Settings → Backup and import → Import a game library: read a CSV or JSON list, review it row by row, then apply as one undoable change. */
export function PlayniteImport() {
  const qc = useQueryClient();
  const settings = useSettings().data;
  const platforms = settings?.platforms ?? [];
  const ref = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<PlaynitePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ r: PlayniteApplyResult; activityId: number | null; undone: boolean } | null>(null);

  const read = async () => {
    if (!file) return;
    setBusy(true);
    setErr(null);
    setDone(null);
    try {
      const text = await file.text();
      setPreview(await api<PlaynitePreview>("/api/import/playnite/preview", { method: "POST", json: { text } }));
    } catch (e) {
      setPreview(null);
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const finished = async (r: PlayniteApplyResult, activityId: number | null) => {
    await qc.invalidateQueries({ queryKey: ["data"] });
    setPreview(null);
    setFile(null);
    if (ref.current) ref.current.value = "";
    setDone({ r, activityId, undone: false });
    toast(activityId == null ? "Nothing new to import from that file." : `Imported: ${plural(r.added, "game")} added${r.filled ? `, ${r.filled} filled in` : ""}.`, { activityId: activityId ?? undefined });
  };
  const undo = async () => {
    if (!done?.activityId) return;
    try {
      await undoActivity(done.activityId);
      await qc.invalidateQueries({ queryKey: ["data"] });
      setDone({ ...done, undone: true });
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <div className="st-block pn-card" id="playnite-import">
      <p className="muted">Any CSV or JSON list of games: a Heroic and Lutris export (the script is under Steam and launchers), a Playnite export, or a file you made yourself.</p>
      <p className="muted">It needs a Name column. It also reads Source, Platforms, Playtime Minutes or Playtime Hours, Last Activity, Completion Status, Release Year and Hidden.</p>
      <a className="btn" href={`${BASE}/library-example.csv`} download="library-example.csv">
        <Icon icon={Download} />Download an example CSV
      </a>
      <input ref={ref} type="file" accept=".csv,.tsv,.txt,.json,text/csv,application/json" aria-label="Game library file" className="st-file" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setErr(null); setPreview(null); setDone(null); }} />
      <p className="hint">You see every game before anything is added. Games you already track are never changed, apart from filling in an empty platform or release year, and importing the same file twice adds nothing.</p>
      {err ? <p className="st-err" role="alert">{err}</p> : null}
      <button type="button" className="btn" disabled={!file || busy} onClick={() => void read()}>
        <Icon icon={Upload} />{busy ? "Reading…" : "Preview import"}
      </button>
      {done ? (
        <div className="sv-done" role="status">
          <h3 className="st-sub">{done.undone ? "Import undone" : done.activityId == null ? "Nothing new" : "Library imported"}</h3>
          {done.undone ? <p>Nothing from that import is left in your tracker.</p> : done.activityId == null ? <p>Every game in that file is already in your tracker.</p> : (
            <>
              <p>Added {plural(done.r.added, "game")}{done.r.completed ? ` (${done.r.completed} as completed)` : ""}{done.r.playing ? `, ${done.r.playing} as playing` : ""}, filled in details on {done.r.filled} and left {done.r.skipped} alone.</p>
              <button type="button" className="btn" onClick={() => void undo()}>Undo import</button>
            </>
          )}
        </div>
      ) : null}
      {preview ? <Review p={preview} platforms={platforms} preferred={settings?.defaultPlatform ?? null} onDone={(r, id) => void finished(r, id)} /> : null}
    </div>
  );
}

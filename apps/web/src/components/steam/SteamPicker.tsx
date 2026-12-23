import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { formatDuration } from "@gt/core";
import { GameArt } from "../GameArt.tsx";
import type { SteamPreview } from "../../lib/types.ts";
import { NoMatches } from "../NoMatches.tsx";
import { defaultFilters, filterRows, invertIds, rangeIds, withIds, type Filters, type LibRow, type SortKey } from "./picker.ts";
import { Select, strOptions } from "../Select.tsx";

const VIRTUAL_OVER = 100;
const ROW = 56;
const ROW_PHONE = 76;
const MIN_HOURS = [0, 1, 5, 10, 25, 50, 100];
const SORTS: { id: SortKey; label: string }[] = [
  { id: "name", label: "Name" },
  { id: "playtime", label: "Most played" },
  { id: "recent", label: "Recently played" },
];
const fmtDate = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

export function libraryRows(p: SteamPreview): LibRow[] {
  return [
    ...p.add.map((g): LibRow => ({ appId: g.appId, name: g.name, playtimeMin: g.playtimeMin, lastPlayedOn: g.lastPlayedOn, tracked: false })),
    ...(p.tracked ?? []).map((g): LibRow => ({ appId: g.appId, name: g.name, playtimeMin: g.playtimeMin, lastPlayedOn: g.lastPlayedOn, tracked: true })),
  ];
}

function Row({ r, on, active, tab, onPick, h, style, idx }: { r: LibRow; on: boolean; active: boolean; tab: boolean; onPick: (e: MouseEvent) => void; h: number; style?: React.CSSProperties; idx: number }) {
  return (
    <div className={`sv-row${on ? " on" : ""}${r.tracked ? " tracked" : ""}${active ? " act" : ""}`} data-index={idx} style={{ minHeight: h, ...style }} onClick={r.tracked ? undefined : onPick}>
      {r.tracked ? <span className="sv-chk-pad" aria-hidden="true" /> : <input type="checkbox" className="sv-chk" data-row={idx} tabIndex={tab ? 0 : -1} checked={on} onChange={() => {}} aria-label={`Select ${r.name}`} />}
      <GameArt game={{ id: -r.appId, title: r.name }} w={46} />
      <span className="sv-name">{r.name}</span>
      <span className="sv-meta">
        <span>{r.playtimeMin > 0 ? formatDuration(r.playtimeMin) : "Not played"}</span>
        {r.lastPlayedOn ? <span className="sv-last">Last played {fmtDate(r.lastPlayedOn)}</span> : null}
      </span>
      {r.tracked ? <span className="sv-tag">In tracker</span> : null}
    </div>
  );
}

/** The Steam library picker: search, filters, sorting, fast selection and a virtualized list. */
export function SteamPicker({ p, selected, onSelect, platform, onPlatform, platforms }: { p: SteamPreview; selected: Set<number>; onSelect: (s: Set<number>) => void; platform: string; onPlatform: (v: string) => void; platforms: string[] }) {
  const all = useMemo(() => libraryRows(p), [p]);
  const [f, setF] = useState<Filters>(defaultFilters);
  const rows = useMemo(() => filterRows(all, f), [all, f]);
  const pickable = useMemo(() => rows.filter((r) => !r.tracked), [rows]);
  const last = useRef<number | null>(null);
  const [cursor, setCursor] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const [phone, setPhone] = useState(() => typeof matchMedia === "function" && matchMedia("(max-width: 760px)").matches);
  useEffect(() => {
    const m = matchMedia("(max-width: 760px)");
    const on = () => setPhone(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  const h = phone ? ROW_PHONE : ROW;
  const virtual = rows.length > VIRTUAL_OVER;
  const virt = useVirtualizer({ count: rows.length, getScrollElement: () => scroller.current, estimateSize: () => h, overscan: 10, enabled: virtual });
  useEffect(() => virt.measure(), [h]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (patch: Partial<Filters>) => {
    setF((o) => ({ ...o, ...patch }));
    last.current = null;
    setCursor(0);
    scroller.current?.scrollTo({ top: 0 });
  };
  const shown = selected.size === 0 ? 0 : pickable.filter((r) => selected.has(r.appId)).length;
  const c = Math.min(cursor, Math.max(0, rows.length - 1));

  const pick = (i: number, e: MouseEvent) => {
    const r = rows[i]!;
    setCursor(i);
    if (e.shiftKey && last.current != null && last.current < rows.length) {
      // The range takes the state of the row you clicked last.
      onSelect(withIds(selected, rangeIds(rows, last.current, i), selected.has(rows[last.current]!.appId)));
    } else {
      onSelect(withIds(selected, [r.appId], !selected.has(r.appId)));
    }
    last.current = i;
  };

  const focusRow = (i: number) => {
    setCursor(i);
    if (virtual) virt.scrollToIndex(i, { align: "auto" });
    requestAnimationFrame(() => requestAnimationFrame(() => scroller.current?.querySelector<HTMLInputElement>(`input[data-row="${i}"]`)?.focus({ preventScroll: false })));
  };
  const onKey = (e: KeyboardEvent) => {
    const dir = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    const to = e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : null;
    if (!dir && to === null) return;
    e.preventDefault();
    let i = to ?? c + dir;
    // Skip rows that can't be picked.
    while (i >= 0 && i < rows.length && rows[i]!.tracked) i += dir || (to === 0 ? 1 : -1);
    if (i < 0 || i >= rows.length) return;
    focusRow(i);
  };

  const item = (i: number, style?: React.CSSProperties) => {
    const r = rows[i]!;
    return <Row key={r.appId} r={r} idx={i} on={selected.has(r.appId)} active={i === c} tab={i === c} h={h} style={style} onPick={(e) => pick(i, e)} />;
  };

  const chip = (label: string, on: boolean, toggle: () => void) => (
    <button type="button" className="chip" aria-pressed={on} onClick={toggle}>{label}</button>
  );
  const emptyAll = p.add.length === 0 && (p.tracked ?? []).length === 0;

  if (emptyAll) return <p className="muted">Everything you own on Steam is already in your tracker.</p>;
  return (
    <div className="sv-picker">
      <div className="sv-tools">
        <div className="field sv-search">
          <label htmlFor="sv-q">Search your library</label>
          <input id="sv-q" type="search" className="inp" value={f.q} onChange={(e) => set({ q: e.target.value })} placeholder="Game name" autoComplete="off" data-filter-search />
        </div>
        <div className="field">
          <label htmlFor="sv-sort">Sort by</label>
          <Select id="sv-sort" value={f.sort} onChange={(v) => set({ sort: v as SortKey })} options={SORTS.map((s) => ({ value: s.id, label: s.label }))} />
        </div>
        <div className="field">
          <label htmlFor="sv-min">Minimum play time</label>
          <Select id="sv-min" value={String(f.minHours)} onChange={(v) => set({ minHours: Number(v) })} options={MIN_HOURS.map((m) => ({ value: String(m), label: m === 0 ? "Any" : `${m} ${m === 1 ? "hour" : "hours"} or more` }))} />
        </div>
        <div className="field">
          <label htmlFor="sv-plat">Platform for added games</label>
          <Select id="sv-plat" value={platform} onChange={onPlatform} options={[{ value: "", label: "No platform" }, ...strOptions(platforms)]} />
        </div>
      </div>
      <div className="sv-chips" role="group" aria-label="Filter the library">
        {chip("Not in tracker", f.notTracked, () => set({ notTracked: !f.notTracked }))}
        {chip("Already in tracker", f.tracked, () => set({ tracked: !f.tracked }))}
        {chip("Played", f.played, () => set({ played: !f.played }))}
        {chip("Never played", f.never, () => set({ never: !f.never }))}
      </div>
      <div className="sv-selbar">
        <span className="sv-showing" aria-live="polite">{rows.length} shown, {shown} of them selected</span>
        <span className="sv-all">
          <button type="button" className="btn ghost" disabled={pickable.length === 0} onClick={() => onSelect(withIds(selected, pickable.map((r) => r.appId), true))}>Select all shown</button>
          <button type="button" className="btn ghost" disabled={shown === 0} onClick={() => onSelect(withIds(selected, pickable.map((r) => r.appId), false))}>Select none</button>
          <button type="button" className="btn ghost" disabled={pickable.length === 0} onClick={() => onSelect(invertIds(selected, rows))}>Invert</button>
        </span>
      </div>
      <p className="muted sv-help">Click a row to tick it, shift-click to tick a range, or use the arrow keys and space. Select all, none and invert only touch the games shown.</p>
      {rows.length === 0 ? (
        // With nothing new to add, "clear" has to show the tracked games too, or the list stays empty.
        <NoMatches onClear={() => set({ ...defaultFilters, tracked: p.add.length === 0, sort: f.sort })} />
      ) : (
        <div ref={scroller} className="sv-scroll" role="group" aria-label="Steam library" onKeyDown={onKey}>
          {virtual ? (
            <div style={{ height: virt.getTotalSize(), position: "relative" }}>
              {virt.getVirtualItems().map((v) => item(v.index, { position: "absolute", top: 0, left: 0, width: "100%", height: v.size, transform: `translateY(${v.start}px)` }))}
            </div>
          ) : (
            rows.map((_, i) => item(i))
          )}
        </div>
      )}
    </div>
  );
}

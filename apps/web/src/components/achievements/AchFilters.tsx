import { Crosshair, History, LayoutGrid, LayoutList, Search, X } from "lucide-react";
import { Select } from "../Select.tsx";
import { Button, Icon } from "../ui.tsx";
import "../../styles/views.css";
import type { AchChoiceCounts, AchFilters, AchSort, AchView, GameFilter, StatusFilter, TypeFilter } from "./achViews.ts";

const VIEWS: [AchView, string, typeof LayoutList][] = [
  ["game", "By game", LayoutList],
  ["hunting", "Hunting", Crosshair],
  ["grid", "Grid", LayoutGrid],
  ["timeline", "Timeline", History],
];

const STATUSES: [StatusFilter, string][] = [["all", "All"], ["unlocked", "Unlocked"], ["locked", "Locked"]];

const GAME_STATUSES: [GameFilter, string][] = [["any", "Any status"], ["playing", "Playing"], ["completed", "Completed"], ["backlog", "Backlog"]];

const SORTS = [
  { value: "order", label: "Your order" },
  { value: "recent", label: "Recently unlocked" },
  { value: "complete", label: "Most complete" },
  { value: "title", label: "Title" },
];

/** Segmented By game / Grid / Timeline switch (icons always, words above phone width). */
export function AchViewSwitch({ value, onChange }: { value: AchView; onChange: (v: AchView) => void }) {
  return (
    <div className="seg-ctl vsw ach-vsw" role="group" aria-label="View">
      {VIEWS.map(([k, label, icon]) => (
        <button key={k} type="button" aria-pressed={value === k} aria-label={`${label} view`} title={`${label} view`} onClick={() => onChange(k)}>
          <Icon icon={icon} />
          <span className="vsw-l">{label}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * Status, search, game / type / rarity filters and the removable chips for what is on. Same row for every view, but the
 * Grid shows whole games, so it leaves out the filters about single achievements.
 */
export function AchFilterBar({
  filters,
  onChange,
  counts,
  q,
  onQ,
  games,
  sort,
  onSort,
  showSort,
  onClear,
  view,
  onView,
}: {
  filters: AchFilters;
  onChange: (f: AchFilters) => void;
  counts: AchChoiceCounts;
  q: string;
  onQ: (q: string) => void;
  /** Games that have achievements (the ones you can filter by). */
  games: { id: number; title: string }[];
  sort: AchSort;
  onSort: (s: AchSort) => void;
  showSort: boolean;
  onClear: () => void;
  view: AchView;
  onView: (v: AchView) => void;
}) {
  const set = (patch: Partial<AchFilters>) => onChange({ ...filters, ...patch });
  const titleOf = (id: number) => games.find((g) => g.id === id)?.title ?? `Game ${id}`;
  const left = games.filter((g) => !filters.games.includes(g.id));
  const each = view !== "grid";
  const chips: { key: string; label: string; remove: () => void }[] = [
    ...filters.games.map((id) => ({ key: `g${id}`, label: titleOf(id), remove: () => set({ games: filters.games.filter((x) => x !== id) }) })),
    ...(filters.gameStatus !== "any" ? [{ key: "status", label: GAME_STATUSES.find(([k]) => k === filters.gameStatus)![1], remove: () => set({ gameStatus: "any" }) }] : []),
    ...(each && filters.type !== "all" ? [{ key: "type", label: filters.type, remove: () => set({ type: "all" }) }] : []),
    ...(each && filters.rare ? [{ key: "rare", label: "Rare", remove: () => set({ rare: false }) }] : []),
  ];
  const active = chips.length > 0 || (each && filters.status !== "all") || q.trim() !== "";
  return (
    <div className="ach-fbar">
      <div className="ach-bar-row" role="search">
        <AchViewSwitch value={view} onChange={onView} />
        {each ? (
          <div className="seg-ctl lg ach-seg" role="group" aria-label="Show achievements">
            {STATUSES.map(([k, label]) => (
              <button key={k} type="button" className={counts.status[k] === 0 ? "is-zero" : undefined} aria-pressed={filters.status === k} onClick={() => set({ status: k })}>
                {label} <span className="num muted">{counts.status[k]}</span>
              </button>
            ))}
          </div>
        ) : null}
        <label className="ach-q">
          <Search aria-hidden="true" className="i" />
          <input type="search" className="inp" aria-label="Search achievements" placeholder="Search achievements" value={q} onChange={(e) => onQ(e.target.value)} data-filter-search />
        </label>
      </div>
      <div className="ach-filters">
        <Select className="sm ach-fsel" fit="min" aria-label="Filter by game" value="" onChange={(v) => v && set({ games: [...filters.games, Number(v)] })} options={[filters.games.length ? { value: "", label: "Add a game" } : { value: "", label: "Any game", count: counts.anyGame }, ...left.map((g) => ({ value: String(g.id), label: g.title, count: counts.games.get(g.id) ?? 0 }))]} />
        <Select className="sm ach-fsel" fit="min" aria-label="Filter by game status" value={filters.gameStatus} onChange={(v) => set({ gameStatus: v as GameFilter })} options={GAME_STATUSES.map(([value, label]) => ({ value, label, count: counts.gameStatus[value] }))} />
        {each ? (
          <>
            <Select className="sm ach-fsel" aria-label="Filter by type" value={filters.type} onChange={(v) => set({ type: v as TypeFilter })} options={[{ value: "all", label: "Any type", count: counts.type.all }, { value: "Base", label: "Base game", count: counts.type.Base }, { value: "DLC", label: "DLC", count: counts.type.DLC }]} />
            <Select className="sm ach-fsel" fit="min" aria-label="Filter by rarity" value={filters.rare ? "rare" : "all"} onChange={(v) => set({ rare: v === "rare" })} options={[{ value: "all", label: "Any rarity", count: counts.rare.all }, { value: "rare", label: "Rare (under 5%)", count: counts.rare.rare }]} />
          </>
        ) : null}
        {showSort ? (
          <label className="sortc-f ach-sort">
            <span>Sort by</span>
            <Select className="sm" fit="min" aria-label="Sort games by" value={sort} onChange={(v) => onSort(v as AchSort)} options={SORTS} />
          </label>
        ) : null}
      </div>
      {chips.length > 0 || active ? (
        <div className="ach-chips" aria-label="Active filters">
          {chips.map((c) => (
            <span className="fchip" key={c.key}>
              <b>{c.label}</b>
              <button type="button" aria-label={`Remove filter ${c.label}`} onClick={c.remove}>
                <Icon icon={X} size={13} />
              </button>
            </span>
          ))}
          {active ? <Button variant="ghost" size="sm" onClick={onClear}>Clear filters</Button> : null}
        </div>
      ) : null}
    </div>
  );
}

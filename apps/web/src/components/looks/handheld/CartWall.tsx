import { memo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { formatDuration } from "@gt/core";
import { shortDate } from "../../../lib/dates.ts";
import type { CompletedView } from "../../../lib/types.ts";
import { usePhone } from "../../../lib/use-media.ts";
import { GameArt } from "../../GameArt.tsx";
import { Skel } from "../../ui.tsx";
import { SortControl, type SortOption } from "../../views/SortControl.tsx";
import type { SortState } from "../../views/types.ts";
import { coverSrc } from "../../wrapped/mood.ts";
import { arrowTarget } from "./arrows.ts";
import { wallMonths, wallSummary } from "./lib.ts";
import { SortSeg, type SortPreset } from "./SortSeg.tsx";
import { useSeen } from "./useSeen.ts";
import { headerOnly, tintVar, useTint } from "./useTint.ts";
import "./parts.css";
import "./cartwall.css";

/* Finished games as a wall of cartridges on ledges, under a strip of the months. */

type Item = CompletedView["rows"][number];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const keyOf = (r: Item) => String(r.completion?.id ?? `g${r.game.id}`);

export interface CartWallProps {
  /** Filtered and sorted, as the table would show them. */
  rows: Item[];
  loading: boolean;
  today: string;
  year: number | "all";
  /** Every finished game, whatever the year. */
  total: number;
  sort: SortState | undefined;
  setSort: (s: SortState | undefined) => void;
  sortOptions: SortOption[];
  yearSeg: ReactNode;
  /** The view switch, shown here on a phone. */
  switcher: ReactNode;
  /** Under the page title. */
  subSlot: HTMLElement | null;
  empty: ReactNode;
  onOpen: (id: number) => void;
}

const Cartridge = memo(function Cartridge({ item, today, current, lit }: { item: Item; today: string; current: boolean; lit: boolean }) {
  const [ref, seen] = useSeen<HTMLButtonElement>();
  const { game, row } = item;
  const tint = useTint(seen || !coverSrc(game) ? headerOnly(game) : null);
  const when = row ? shortDate(row.completedOn, today) : "No completion record";
  const played = row?.playedMin != null ? formatDuration(row.playedMin) : null;
  const label = [game.title, row?.score != null ? `score ${row.score}` : null, row ? `finished ${when}` : when.toLowerCase(), played ? `${played} played` : null, row?.hundredPercent ? "at 100%" : null].filter(Boolean).join(", ");
  return (
    <li>
      <button ref={ref} type="button" className="hh-cart hh-done" style={tintVar(tint)} data-game-id={game.id} data-key={keyOf(item)} data-lit={lit || undefined} tabIndex={current ? 0 : -1} aria-label={label} title={game.title}>
        <span className="hh-grip" />
        <span className="hh-label"><GameArt game={game} /></span>
        <span className="hh-cart-foot">
          <span className="hh-cart-text">
            <b>{game.title}</b>
            <span>
              {[when, played].filter(Boolean).join(", ")}
              {row?.hundredPercent ? <em>100%</em> : null}
            </span>
          </span>
          {row?.score != null ? <span className="hh-sticker" data-score={row.score >= 10 ? "ten" : row.score >= 9 ? "nine" : undefined}>{row.score}</span> : null}
        </span>
      </button>
    </li>
  );
});

export default function CartWall({ rows, loading, today, year, total, sort, setSort, sortOptions, yearSeg, switcher, subSlot, empty, onOpen }: CartWallProps) {
  const phone = usePhone();
  const list = useRef<HTMLUListElement>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [month, setMonth] = useState<string | null>(null);

  if (loading) return <div className="hh-wall-view" aria-busy="true"><Skel h={90} r={12} /><Skel h={360} r={18} /></div>;

  const current = rows.some((r) => keyOf(r) === focused) ? focused : rows[0] ? keyOf(rows[0]) : null;
  const scored = rows.flatMap((r) => (r.row?.score != null ? [r.row.score] : []));
  const summary = wallSummary({
    count: rows.length,
    year,
    total,
    playedMin: rows.reduce((a, r) => a + (r.row?.playedMin ?? 0), 0),
    average: scored.length ? scored.reduce((a, b) => a + b, 0) / scored.length : null,
    full: rows.filter((r) => r.row?.hundredPercent).length,
  });
  const months = wallMonths(rows.map((r) => ({ completedOn: r.row?.completedOn, title: r.game.title })), year);
  const most = Math.max(1, ...months.flatMap((y) => y.months.map((m) => m.titles.length)));
  const presets: SortPreset[] = [
    { label: "Latest", sort: { id: "date", desc: true } },
    { label: "Best score", sort: { id: "score", desc: true } },
    ...(sortOptions.some((o) => o.id === "played") ? [{ label: "Longest", sort: { id: "played", desc: true } }] : []),
  ];

  /** Light the month's cartridges and go to the first. */
  const show = (at: string) => {
    setMonth(at);
    const hit = rows.find((r) => r.row?.completedOn.startsWith(at));
    const el = hit && list.current?.querySelector<HTMLElement>(`[data-key="${keyOf(hit)}"]`);
    el?.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    el?.focus({ preventScroll: true });
  };
  const cartOf = (e: { target: EventTarget }) => (e.target as HTMLElement).closest<HTMLButtonElement>(".hh-done");
  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    const at = cartOf(e);
    if (!at || e.metaKey || e.ctrlKey || e.altKey) return;
    const to = arrowTarget([...e.currentTarget.querySelectorAll<HTMLElement>(".hh-done")], at, e.key);
    if (to === null) return;
    e.preventDefault();
    to?.focus();
  };

  return (
    <div className="hh-wall-view">
      {subSlot ? createPortal(summary, subSlot) : null}
      <div className="hh-wall-bar">
        {yearSeg}
        {phone ? (
          <div className="hh-wall-phone">
            <SortControl options={sortOptions} sort={sort} onChange={setSort} />
            {switcher}
          </div>
        ) : (
          <SortSeg presets={presets} sort={sort} setSort={setSort} options={sortOptions} label="Order of the wall" />
        )}
      </div>
      {!rows.length ? (
        <div className="hh-wall-empty">{empty}</div>
      ) : (
        <>
          <div className="hh-months">
            {months.map((y) => (
              <div key={y.year} className="hh-month-row">
                <span aria-hidden="true">{y.year}</span>
                <ol aria-label={`Finished each month in ${y.year}`}>
                  {y.months.map((m, i) => {
                    const at = `${y.year}-${String(i + 1).padStart(2, "0")}`;
                    const tip = `${MONTHS[i]} ${y.year}: ${m.titles.length ? m.titles.join(", ") : "nothing finished"}`;
                    return (
                      <li key={at}>
                        <button type="button" title={tip} aria-label={tip} aria-disabled={!m.titles.length || undefined} aria-pressed={m.titles.length ? month === at : undefined} onClick={() => m.titles.length && show(at)}>
                          <span className="hh-cells" aria-hidden="true">
                            {Array.from({ length: Math.min(most, 6) }, (_, n) => <i key={n} className={n < Math.ceil((m.titles.length * Math.min(most, 6)) / most) ? "on" : undefined} />)}
                          </span>
                          <span aria-hidden="true">{MONTHS[i]!.slice(0, phone ? 1 : 3)}</span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </div>
            ))}
          </div>
          <ul
            ref={list}
            className={`hh-wall ${rows.length <= 4 ? "huge" : rows.length <= 9 ? "few" : "many"}`}
            aria-label="Finished games. Arrow keys move along the wall, Enter opens a game."
            onFocus={(e) => {
              const at = cartOf(e);
              if (at) setFocused(at.dataset.key!);
            }}
            onClick={(e) => {
              const at = cartOf(e);
              if (at) onOpen(Number(at.dataset.gameId));
            }}
            onKeyDown={onKeyDown}
          >
            {rows.map((r) => (
              <Cartridge key={keyOf(r)} item={r} today={today} current={keyOf(r) === current} lit={!!month && !!r.row?.completedOn.startsWith(month)} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

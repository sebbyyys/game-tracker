import { Lock, MoreHorizontal } from "lucide-react";
import { memo, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { formatPercent, isRare } from "@gt/core";
import { GameArt, type ArtGame } from "../GameArt.tsx";
import { Button, Icon } from "../ui.tsx";
import { shortDate } from "../../lib/dates.ts";
import type { Achievement } from "../../lib/types.ts";
import { AchIcon } from "./AchIcon.tsx";
import { HIDDEN_BY_STEAM, hiddenBySteam } from "./achOne.ts";
import { FOLD_OVER, drawCount, quietText, rowsToYear, timelineEntries, type Milestone, type TlBlock, type TlEntry } from "./achTimeline.ts";
import { longDate, monthLabel } from "./achViews.ts";
import { AchievementsIcon, RareIcon } from "../icons/OwnIcon.tsx";

/** Rows drawn at first, and added each time the end comes near. */
const STEP = 80;

export interface ItemHandlers {
  title: (id: number) => string;
  game: (id: number) => ArtGame;
  onSelect: (id: number) => void;
  onOpenGame: (id: number) => void;
  onEdit: (a: Achievement) => void;
  onMenu: (a: Achievement, anchor: HTMLElement) => void;
}

function Rarity({ a }: { a: Achievement }) {
  if (a.rarityPct == null) return <span className="ach-rarity dash" title="Rarity unknown">—</span>;
  const rare = isRare(a);
  return (
    <span className={`ach-rarity${rare ? " rare" : ""}`} title={`${a.rarityPct}% of players have this`}>
      {rare ? <Icon icon={RareIcon} small label="Rare" /> : null}
      {formatPercent(a.rarityPct / 100, 1)}
    </span>
  );
}

const Item = memo(function Item({ a, sel, single, onSelect, onEdit, onMenu }: { a: Achievement; sel: boolean; single: boolean; onSelect: (id: number) => void; onEdit: (a: Achievement) => void; onMenu: (a: Achievement, anchor: HTMLElement) => void }) {
  const hidden = hiddenBySteam(a);
  return (
    <li
      data-id={a.id}
      className={`ach-tl-item${sel ? " sel" : ""}${isRare(a) ? " rare" : ""}`}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.key === "x" && !e.metaKey && !e.ctrlKey && !e.altKey) {
          e.preventDefault();
          onSelect(a.id);
        }
      }}>
      <input type="checkbox" className="cb ach-chk" checked={sel} onChange={() => onSelect(a.id)} aria-label={`Select ${a.name}`} />
      {a.hasIcon ? <AchIcon a={a} /> : <span className="ach-ph ach-tl-ph" aria-hidden="true"><Icon icon={a.status === "Unlocked" ? AchievementsIcon : Lock} /></span>}
      <button type="button" className="ach-name" title={single ? undefined : (a.description ?? undefined)} onClick={() => onEdit(a)}>
        <span className="t">{a.name}{a.type !== "Base" ? <em>{a.type}</em> : null}</span>
        {single && (a.description || hidden) ? <span className={`d${hidden ? " steam-hid" : ""}`}>{a.description || HIDDEN_BY_STEAM}</span> : null}
      </button>
      <Rarity a={a} />
      <button type="button" className="ibtn2" aria-label={`Actions for ${a.name}`} aria-haspopup="menu" onClick={(e) => onMenu(a, e.currentTarget)}>
        <Icon icon={MoreHorizontal} />
      </button>
    </li>
  );
});

/** One game's unlocks on one day. */
function Block({ block, date, open, onFold, selected, h }: { block: TlBlock; date: string | null; open: boolean; onFold: () => void; selected: ReadonlySet<number>; h: ItemHandlers }) {
  const list = useId();
  const title = h.title(block.gameId);
  const folds = block.items.length > FOLD_OVER;
  const shown = folds && !open ? block.items.slice(0, FOLD_OVER) : block.items;
  return (
    <section className={`pn ach-tl-block${block.allDone ? " all-done" : ""}`} data-game-id={block.gameId} aria-label={`${title}, ${date ? longDate(date) : "no date"}`}>
      <header className="ach-tl-head">
        <GameArt game={h.game(block.gameId)} w={64} />
        <span className="ach-tl-ht">
          <button type="button" className="rowlink" onClick={() => h.onOpenGame(block.gameId)}>{title}</button>
          <span className="ach-tl-n">{block.items.length} unlocked</span>
        </span>
        {block.allDone ? (
          <span className="ach-tl-mile">
            <Icon icon={AchievementsIcon} small />
            {block.allDone === 1 ? "All done" : `All ${block.allDone} achievements`}
          </span>
        ) : null}
      </header>
      <ul id={list}>
        {shown.map((a) => (
          <Item key={a.id} a={a} sel={selected.has(a.id)} single={block.items.length === 1} onSelect={h.onSelect} onEdit={h.onEdit} onMenu={h.onMenu} />
        ))}
      </ul>
      {folds ? (
        <button type="button" className="ach-tl-more" aria-expanded={open} aria-controls={list} onClick={onFold}>
          {open ? "Show fewer" : `Show ${block.items.length - FOLD_OVER} more`}
        </button>
      ) : null}
    </section>
  );
}

/**
 * Unlocked achievements on one line, newest first: a dot a day, marks for months and years, quiet stretches written in.
 * Only the top is drawn at first; more follows as you scroll (or with the button).
 */
export function AchTimeline({ items, done, selected, h }: { items: Achievement[]; done: ReadonlyMap<number, Milestone>; selected: ReadonlySet<number>; h: ItemHandlers }) {
  const entries = useMemo(() => timelineEntries(items, done, h.title), [items, done, h.title]);
  const years = useMemo(() => entries.flatMap((e) => (e.kind === "year" ? [e.year] : [])), [entries]);
  const [budget, setBudget] = useState(STEP);
  const [openBlocks, setOpenBlocks] = useState<ReadonlySet<string>>(() => new Set());
  const [jump, setJump] = useState<{ year: string } | null>(null);
  const count = drawCount(entries, budget);
  const more = count < entries.length;
  const sentinel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = sentinel.current;
    if (!more || !el || typeof IntersectionObserver === "undefined") return;
    const seen = new IntersectionObserver(
      (list) => {
        if (!list.some((e) => e.isIntersecting)) return;
        seen.disconnect();
        setBudget((b) => b + STEP);
      },
      { rootMargin: "600px" },
    );
    seen.observe(el);
    return () => seen.disconnect();
  }, [more, budget]);

  // A year further down is drawn first, then scrolled to.
  useEffect(() => {
    if (!jump) return;
    const el = document.getElementById(`ach-tl-y${jump.year}`);
    el?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    el?.focus({ preventScroll: true });
  }, [jump]);
  const toYear = (year: string) => {
    setBudget((b) => Math.max(b, rowsToYear(entries, year) + STEP));
    setJump({ year });
  };

  const block = (b: TlBlock, date: string | null) => {
    const key = `${date ?? ""}:${b.gameId}`;
    const fold = () =>
      setOpenBlocks((s) => {
        const n = new Set(s);
        if (!n.delete(key)) n.add(key);
        return n;
      });
    return <Block key={b.gameId} block={b} date={date} open={openBlocks.has(key)} onFold={fold} selected={selected} h={h} />;
  };

  const entry = (e: TlEntry) => {
    switch (e.kind) {
      case "year":
        return (
          <li key={e.key} className="ach-tl-year">
            <h2 id={`ach-tl-y${e.year}`} tabIndex={-1}>{e.year}</h2>
          </li>
        );
      case "month":
        return (
          <li key={e.key} className="ach-tl-month">
            <h3>
              {monthLabel(e.month).replace(/ \d+$/, "")}
              <span className="sr-only"> {e.month.slice(0, 4)}</span>
            </h3>
          </li>
        );
      case "gap":
        return <li key={e.key} className="ach-tl-gap">{quietText(e.months)}</li>;
      case "day":
        return (
          <li key={e.key} className={`ach-tl-day${e.rare ? " rare" : ""}`} data-date={e.date}>
            <span className="ach-tl-dot" aria-hidden="true" />
            <time className="ach-tl-date" dateTime={e.date} title={longDate(e.date)}>{shortDate(e.date, e.date)}</time>
            <div className="ach-tl-blocks">{e.blocks.map((b) => block(b, e.date))}</div>
          </li>
        );
      case "nodate":
        return (
          <li key={e.key} className="ach-tl-year ach-tl-nodate">
            <h2>No date</h2>
          </li>
        );
      case "undated":
        return (
          <li key={e.key} className="ach-tl-day undated">
            <div className="ach-tl-blocks">{block(e.block, null)}</div>
          </li>
        );
    }
  };

  return (
    <div className="ach-tl">
      {years.length > 1 ? (
        <div className="ach-tl-years" role="group" aria-label="Jump to a year">
          <span aria-hidden="true">Jump to</span>
          {years.map((y) => (
            <Button key={y} size="sm" onClick={() => toYear(y)}>{y}</Button>
          ))}
        </div>
      ) : null}
      <ol className="ach-tl-line">
        {entries.slice(0, count).map(entry)}
        {more ? (
          <li className="ach-tl-older">
            <div ref={sentinel} aria-hidden="true" />
            <Button size="sm" onClick={() => setBudget((b) => b + STEP)}>Show older achievements</Button>
          </li>
        ) : null}
      </ol>
    </div>
  );
}

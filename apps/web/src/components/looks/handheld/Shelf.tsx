import { Dices } from "lucide-react";
import { memo, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { formatDuration, pluralize } from "@gt/core";
import { useGame, useStats } from "../../../lib/queries.ts";
import { toast } from "../../../lib/undo.ts";
import { usePhone } from "../../../lib/use-media.ts";
import { KebabTrigger, type OpenRowPop, type Row } from "../../backlog/cells.tsx";
import { niceDate } from "../../drawer/shared.tsx";
import { GameArt, type ArtGame } from "../../GameArt.tsx";
import { weightedIndex } from "../../pick/case-logic.ts";
import { Icon, Skel } from "../../ui.tsx";
import { SortControl, type SortOption } from "../../views/SortControl.tsx";
import type { SortState } from "../../views/types.ts";
import { coverSrc } from "../../wrapped/mood.ts";
import { initials } from "../../../lib/art.ts";
import { shelfSummary, shortHours, spineWidth } from "./lib.ts";
import { Roll } from "./Roll.tsx";
import { useFlick } from "./useFlick.ts";
import { tintVar, useTint } from "./useTint.ts";
import "./shelf.css";

/* The backlog as a shelf: a preview screen, then one spine per game, thicker for a longer one. */

export interface ShelfProps {
  /** Filtered and sorted, as the table would show them. */
  rows: Row[];
  loading: boolean;
  /** "21 games owned" and the like. */
  games: (n: number) => string;
  sort: SortState | undefined;
  setSort: (s: SortState | undefined) => void;
  sortOptions: SortOption[];
  empty: ReactNode;
  /** The view switch, shown here on a phone (on wider screens it sits in the page's bar). */
  switcher: ReactNode;
  /** Places in the page's bar: under the title, and beside the other controls. */
  introSlot: HTMLElement | null;
  sortSlot: HTMLElement | null;
  onOpen: (id: number) => void;
  onStart: (game: Row["game"]) => void;
  openPop: OpenRowPop;
}

const SORTS: { label: string; sort: SortState }[] = [
  { label: "Pick order", sort: { id: "pick", desc: false } },
  { label: "Shortest", sort: { id: "main", desc: false } },
  { label: "Longest", sort: { id: "main", desc: true } },
  { label: "Priority", sort: { id: "priority", desc: false } },
  { label: "A to Z", sort: { id: "title", desc: false } },
];

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const PIPS: Record<string, number> = { High: 3, Medium: 2, Low: 1 };

function Pips({ n }: { n: number }) {
  return (
    <span className="hh-pips" data-n={n} aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

// One observer for every spine: a cover is only read for its colour once its spine comes near the screen.
const seeing = new WeakMap<Element, () => void>();
let observer: IntersectionObserver | undefined;
function useSeen() {
  const ref = useRef<HTMLButtonElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    observer ??= new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          seeing.get(e.target)?.();
          observer?.unobserve(e.target);
        }
      },
      { rootMargin: "300px" },
    );
    seeing.set(el, () => setSeen(true));
    observer.observe(el);
    return () => observer?.unobserve(el);
  }, []);
  return [ref, seen] as const;
}

/** The small header picture is all a spine needs, so its colour is read from that rather than the big hero art. */
const headerOnly = (g: Row["game"]): ArtGame => (g.artKinds?.includes("header") ? { ...g, artKinds: ["header"] } : g);

const lengthWords = (g: Row["game"]) => (g.ongoing ? "ongoing" : g.hltbMainMin ? `${formatDuration(g.hltbMainMin)} main story` : "no length yet");

const Spine = memo(function Spine({ r, pos, of, current, lit }: { r: Row; pos: number; of: number; current: boolean; lit: boolean }) {
  const [ref, seen] = useSeen();
  const g = r.game;
  // Without art the colour comes from the title, which costs nothing, so it needn't wait to be seen.
  const tint = useTint(seen || !coverSrc(g) ? headerOnly(g) : null);
  const main = g.ongoing ? null : g.hltbMainMin;
  const width = spineWidth(main);
  const label = [g.title, lengthWords(g), g.priority ? `${g.priority.toLowerCase()} priority` : null, g.platform, r.row.wishlist ? "on the wishlist" : null, g.type === "DLC" ? "DLC" : null].filter(Boolean).join(", ");
  return (
    <li>
      <button
        ref={ref}
        type="button"
        className={`hh-spine${main ? "" : " none"}`}
        data-game-id={g.id}
        data-current={current || undefined}
        data-lit={lit || undefined}
        tabIndex={current ? 0 : -1}
        aria-label={`${label}. ${pos} of ${of}.`}
        title={g.title}
        style={{ "--tint": tint, "--w": `${width}px`, "--frac": (width - 46) / 86 } as CSSProperties}
      >
        <span className="hh-spine-art"><GameArt game={g} /></span>
        <span className="hh-spine-title"><span>{g.title}</span></span>
        <span className="hh-spine-foot" aria-hidden="true">
          <Pips n={PIPS[g.priority ?? ""] ?? 0} />
          <b>{main ? shortHours(main) : g.ongoing ? "∞" : "?"}</b>
        </span>
      </button>
    </li>
  );
});

/** The screen above the shelf: whichever spine is in focus. */
function Preview({ r, place, onOpen, onStart, openPop }: { r: Row; place: string | null } & Pick<ShelfProps, "onOpen" | "onStart" | "openPop">) {
  const g = r.game;
  // Genre, note and date come with the whole game; wait for the focus to settle before asking.
  const [settled, setSettled] = useState(g.id);
  useEffect(() => {
    const t = setTimeout(() => setSettled(g.id), 180);
    return () => clearTimeout(t);
  }, [g.id]);
  const detail = useGame(settled);
  const info = detail.data?.game.id === g.id ? detail.data.game : null;
  const tint = useTint(g);
  const src = coverSrc(g);
  const facts = [info?.genre, g.releaseYear, g.platform].filter(Boolean).join(", ");
  const since = info?.addedOn ? `On the ${r.row.wishlist ? "wishlist" : "shelf"} since ${niceDate(info.addedOn)}.` : "";
  return (
    <section className="hh-screen hh-now hh-preview" style={tintVar(tint)} aria-label={`About ${g.title}`} data-game-id={g.id}>
      {src ? <img key={src} className="hh-screen-art" src={src} alt="" /> : <span className="hh-screen-art hh-noart" aria-hidden="true">{initials(g.title)}</span>}
      <div className="hh-now-body">
        <h2><button type="button" title={g.title} onClick={() => onOpen(g.id)}>{g.title}</button></h2>
        <p className="hh-sub">{[facts ? `${facts}.` : "", since].filter(Boolean).join(" ") || "\u00a0"}</p>
        <dl className="hh-readouts">
          <div>
            <dt>Main story</dt>
            <dd>{g.ongoing ? "No end" : g.hltbMainMin ? <Roll value={formatDuration(g.hltbMainMin)} /> : "Unknown"}</dd>
          </div>
          <div>
            <dt>Priority</dt>
            <dd>
              <button type="button" className="hh-prio" aria-haspopup="menu" aria-label={`Priority ${g.priority ?? "Not set"} for ${g.title}, change`} onClick={(e) => openPop("prio", g, e.currentTarget)}>
                {g.priority ?? "Not set"}
              </button>
            </dd>
          </div>
          {place ? (
            <div>
              <dt>Pick order</dt>
              <dd><Roll value={place} /></dd>
            </div>
          ) : null}
        </dl>
        {info?.notes ? <p className="hh-pace hh-note">{info.notes}</p> : null}
        <div className="hh-pv-keys">
          <button type="button" className="btn primary" onClick={() => onStart(g)}>Start playing</button>
          <button type="button" className="btn" onClick={() => onOpen(g.id)}>Details</button>
          <KebabTrigger game={g} onOpen={openPop} />
        </div>
      </div>
    </section>
  );
}

export default function Shelf({ rows, loading, games, sort, setSort, sortOptions, empty, switcher, introSlot, sortSlot, onOpen, onStart, openPop }: ShelfProps) {
  const phone = usePhone();
  const stats = useStats();
  const list = useRef<HTMLUListElement>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const { lit, busy, flick, clear } = useFlick();
  const shownId = lit ?? focused;
  const current = rows.find((r) => r.game.id === shownId) ?? rows[0];
  // As the table's Pick column: "=" marks a shared rank, and nothing shows when every game has the same one.
  const ranks = rows.flatMap((r) => (r.row.pickRank != null ? [r.row.pickRank] : []));
  const rank = current?.row.pickRank;
  const place = rank != null && new Set(ranks).size > 1 ? `${ranks.filter((x) => x === rank).length > 1 ? "=" : ""}${rank} of ${ranks.length}` : null;
  const mainMin = rows.reduce((a, r) => a + (r.game.ongoing ? 0 : (r.game.hltbMainMin ?? 0)), 0);

  const spineOf = (e: { target: EventTarget }) => (e.target as HTMLElement).closest<HTMLButtonElement>(".hh-spine");
  const show = (el: HTMLButtonElement | null) => {
    if (!el || busy) return;
    clear();
    setFocused(Number(el.dataset.gameId));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    const at = spineOf(e);
    if (!at || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key.toLowerCase() === "p") {
      const hit = rows.find((r) => r.game.id === Number(at.dataset.gameId));
      if (hit) onStart(hit.game);
      e.preventDefault();
      return;
    }
    const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>(".hh-spine")];
    const i = all.indexOf(at);
    let to: HTMLButtonElement | undefined;
    if (e.key === "ArrowRight") to = all[i + 1];
    else if (e.key === "ArrowLeft") to = all[i - 1];
    else if (e.key === "Home") to = all[0];
    else if (e.key === "End") to = all[all.length - 1];
    else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      // The nearest spine on the shelf above or below.
      const down = e.key === "ArrowDown";
      const top = (el: HTMLElement) => el.parentElement!.offsetTop;
      const mid = (el: HTMLElement) => el.parentElement!.offsetLeft + el.parentElement!.offsetWidth / 2;
      const x = mid(at);
      let j = i;
      while (all[j] && top(all[j]!) === top(at)) j += down ? 1 : -1;
      const row = all[j] ? top(all[j]!) : null;
      for (; all[j] && top(all[j]!) === row; j += down ? 1 : -1) if (!to || Math.abs(mid(all[j]!) - x) < Math.abs(mid(to) - x)) to = all[j];
    } else return;
    e.preventDefault();
    to?.focus();
  };

  // The same weighted draw as "Open a case", over the games you own and can finish.
  const pick = () => {
    const owned = rows.filter((r) => r.row.owned && !r.game.ongoing);
    const pool = owned.length ? owned : rows;
    const won = pool[weightedIndex(pool.map((r) => Math.max(1, r.row.pickScore ?? 1)))]!;
    const ids = rows.map((r) => r.game.id);
    const spine = () => list.current?.querySelector<HTMLElement>(`.hh-spine[data-game-id="${won.game.id}"]`);
    spine()?.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
    flick(ids, ids.indexOf(won.game.id), (id) => {
      setFocused(id);
      spine()?.focus({ preventScroll: true });
      toast(`Tonight: ${won.game.title}.`);
    });
  };

  if (loading) return <div className="hh-shelf-view" aria-busy="true"><Skel h={280} r={18} /><Skel h={262} r={12} /></div>;

  const extra = sort && !SORTS.some((s) => s.sort.id === sort.id && s.sort.desc === sort.desc) ? sortOptions.find((o) => o.id === sort.id) : undefined;
  const head = (
    <div className="hh-shelf-head">
      <p>{shelfSummary({ games: games(rows.length), mainMin, perWeek: stats.data?.pace?.minPerWeek })}</p>
      {rows.length > 1 ? <button type="button" className="btn primary" disabled={busy} onClick={pick}><Icon icon={Dices} /> Pick for me</button> : null}
    </div>
  );
  const order = (
    <div className="hh-shelf-bar">
      {phone ? (
        <>
          <SortControl options={sortOptions} sort={sort} onChange={setSort} />
          {switcher}
        </>
      ) : (
        <div className="seg-ctl lg" role="group" aria-label="Order of the shelf">
          {SORTS.map((s) => (
            <button key={s.label} type="button" aria-pressed={sort ? s.sort.id === sort.id && s.sort.desc === sort.desc : s.sort.id === "pick"} onClick={() => setSort(s.sort)}>
              {s.label}
            </button>
          ))}
          {extra && sort ? (
            <button type="button" aria-pressed="true" onClick={() => setSort({ ...sort, desc: !sort.desc })}>
              {extra.label} {sort.desc ? "↓" : "↑"}
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
  return (
    <div className="hh-shelf-view">
      {introSlot ? createPortal(head, introSlot) : null}
      {sortSlot ? createPortal(order, sortSlot) : null}
      {!current ? (
        <div className="hh-shelf-empty">{empty}</div>
      ) : (
        <>
          {phone ? null : <Preview r={current} place={place} onOpen={onOpen} onStart={onStart} openPop={openPop} />}
          <ul
            ref={list}
            className="hh-shelf"
            aria-label="Backlog shelf. Arrow keys move along it, Enter opens a game, P starts it."
            onFocus={(e) => show(spineOf(e))}
            onPointerOver={(e) => e.pointerType === "mouse" && show(spineOf(e))}
            onClick={(e) => {
              const at = spineOf(e);
              if (at) onOpen(Number(at.dataset.gameId));
            }}
            onKeyDown={onKeyDown}
          >
            {rows.map((r, i) => (
              <Spine key={r.game.id} r={r} pos={i + 1} of={rows.length} current={r.game.id === current.game.id} lit={r.game.id === lit} />
            ))}
          </ul>
          <p className="hh-legend">
            Thicker spine, longer game. <Pips n={3} /> High <Pips n={2} /> Medium <Pips n={1} /> Low priority. A striped spine has no length yet.
          </p>
          <p className="vh" aria-live="polite">{pluralize(rows.length, "game")} on the shelf.</p>
        </>
      )}
    </div>
  );
}

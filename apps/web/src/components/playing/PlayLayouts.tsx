import { AlertCircle, ArrowLeft, ChevronDown } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { actions, addedText, useRunAction } from "../../lib/actions.ts";
import { lastPlayedText, shortDate } from "../../lib/dates.ts";
import { AddTime } from "../actions/AddTime.tsx";
import { GameArt, Icon } from "../ui.tsx";
import { PlaythroughEditor } from "./PlaythroughEditor.tsx";
import { fromField, metaLine, ofLine, QuickAdd } from "./layoutBits.tsx";
import { Bar, quietNote, TimeLeft, type PlayingItem } from "./parts.tsx";
import { FactList, genreYear, RowFacts, steamHours, useFacts } from "./facts.tsx";

export interface LayoutProps {
  /** Games being played, then games on hold, each already sorted. */
  active: PlayingItem[];
  held: PlayingItem[];
  today: string;
  /** The playthrough id in `?open=`, or null. */
  openId: number | null;
  setOpen: (id: number | null) => void;
  showLeft: boolean;
  enter: boolean;
}

const HoldTag = () => <span className="pl-tag">On hold</span>;
const OngoingTag = () => <span className="pl-tag ongoing">Ongoing</span>;
const pct = (i: PlayingItem) => Math.round((i.row.progress ?? 0) * 100);

/** The line of text under a title: where it is, how far, and (unless hidden) how long is left. */
function Note({ item }: { item: PlayingItem }) {
  const n = quietNote(item.row, item.game.ongoing);
  return n ? (
    <span className="pl-warn">
      <Icon icon={AlertCircle} /> {n}
    </span>
  ) : null;
}

/* ── A: List. Slim rows; the editor unfolds under the open one. ── */

function ListRow({ item, props, focusMe, clearFocus }: { item: PlayingItem; props: LayoutProps; focusMe: boolean; clearFocus: () => void }) {
  const r = item.row;
  const id = r.playthroughId;
  const open = props.openId === id;
  const head = useRef<HTMLButtonElement>(null);
  const [quick, setQuick] = useState(false);
  const f = useFacts(item);
  const showLeft = props.showLeft && !item.game.ongoing;
  useEffect(() => {
    if (focusMe) {
      head.current?.focus();
      clearFocus();
    }
  }, [focusMe, clearFocus]);
  return (
    <article className={`pl-item${open ? " open" : ""}${r.onHold ? " held" : ""}`} aria-label={r.title} data-pt={id}>
      <div className="pl-row">
        <button ref={head} type="button" className={`pl-head${showLeft ? "" : " nl"}`} aria-expanded={open} aria-controls={`pl-ed-${id}`} onClick={() => props.setOpen(open ? null : id)}>
          <GameArt game={item.game} w={96} />
          <span className="pl-main">
            <span className="pl-title">
              {r.title}
              {item.game.ongoing ? <OngoingTag /> : null}
              {r.onHold ? <HoldTag /> : null}
            </span>
            <span className="pl-meta">{[genreYear(f), metaLine(r, props.today, showLeft)].filter(Boolean).join(", ")}</span>
            {showLeft ? <Bar title={r.title} frac={r.progress ?? 0} pct={pct(item)} enter={props.enter} plain /> : null}
            <span className="pl-line">
              {showLeft ? ofLine(r) : `${ofLine(r, false)}, last played ${lastPlayedText(r, props.today)}`}
              <Note item={item} />
            </span>
          </span>
          <RowFacts f={f} row={r} today={props.today} lastPlayed={showLeft} />
          {showLeft ? (
            <span className="pl-left">
              <TimeLeft minutes={r.hoursLeftMin} />
              <span>{r.hoursLeftMin == null ? "no target time" : "left"}</span>
            </span>
          ) : null}
          <Icon icon={ChevronDown} className="pl-chev" />
        </button>
        <QuickAdd item={item} open={quick} onToggle={() => setQuick((q) => !q)} />
      </div>
      {quick ? (
        <div className="pl-quick">
          <AddTime playthroughId={id} title={r.title} compact />
        </div>
      ) : null}
      {open ? (
        <div id={`pl-ed-${id}`} className="pl-edit" role="region" aria-label={`Edit ${r.title}`}>
          <PlaythroughEditor item={item} today={props.today} />
        </div>
      ) : null}
    </article>
  );
}

/** Up and Down move between games, Enter opens the editor (the row is a button), Escape closes it. */
function useListKeys(props: LayoutProps, scope: string, headSelector: string) {
  const root = useRef<HTMLDivElement>(null);
  const [focusId, setFocusId] = useState<number | null>(null);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || fromField(e)) return;
    const el = e.target as HTMLElement;
    if (e.key === "Escape" && props.openId != null && el.closest(scope)) {
      e.preventDefault();
      setFocusId(props.openId);
      props.setOpen(null);
      return;
    }
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && el.matches(headSelector)) {
      const heads = [...(root.current?.querySelectorAll<HTMLElement>(headSelector) ?? [])];
      const next = heads[heads.indexOf(el) + (e.key === "ArrowDown" ? 1 : -1)];
      if (next) {
        e.preventDefault();
        next.focus();
      }
    }
  };
  return { root, onKeyDown, focusId, clearFocus: () => setFocusId(null) };
}

export function ListLayout(props: LayoutProps) {
  const { root, onKeyDown, focusId, clearFocus } = useListKeys(props, ".pl-item.open", ".pl-head");
  const row = (i: PlayingItem) => <ListRow key={i.row.playthroughId} item={i} props={props} focusMe={focusId === i.row.playthroughId} clearFocus={clearFocus} />;
  return (
    <div ref={root} className="pl-list" onKeyDown={onKeyDown} role="group" aria-label="Games on the go">
      {/* One flat list of keyed children, so a game moving to On hold keeps its editor state. */}
      {[...props.active.map(row), ...(props.held.length ? [<h2 key="hold" className="pl-group">On hold</h2>] : []), ...props.held.map(row)]}
    </div>
  );
}

/* ── B: Two panes. A compact list on the left, the selected game's editor on the right. ── */

export function PanesLayout(props: LayoutProps) {
  const all = [...props.active, ...props.held];
  const picked = all.find((i) => i.row.playthroughId === props.openId);
  const sel = picked ?? all[0]!;
  const root = useRef<HTMLDivElement>(null);
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || fromField(e)) return;
    const el = e.target as HTMLElement;
    if (el.matches(".pp-item") && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      const heads = [...(root.current?.querySelectorAll<HTMLElement>(".pp-item") ?? [])];
      const next = heads[heads.indexOf(el) + (e.key === "ArrowDown" ? 1 : -1)];
      if (next) {
        e.preventDefault();
        next.focus();
        props.setOpen(Number(next.dataset.pt));
      }
    } else if (el.matches(".pp-item") && e.key === "Enter") {
      e.preventDefault();
      props.setOpen(sel.row.playthroughId);
      document.querySelector<HTMLElement>(".pp-main .ed input, .pp-main .ed button")?.focus();
    }
  };
  const item = (i: PlayingItem) => {
    const r = i.row;
    const on = sel.row.playthroughId === r.playthroughId;
    const showLeft = props.showLeft && !i.game.ongoing;
    return (
      <button key={r.playthroughId} type="button" className={`pp-item${on ? " on" : ""}${r.onHold ? " held" : ""}`} data-pt={r.playthroughId} aria-current={on ? "true" : undefined} onClick={() => props.setOpen(r.playthroughId)}>
        <span className="pp-title">
          {r.title}
          {i.game.ongoing ? <OngoingTag /> : null}
          {r.onHold ? <HoldTag /> : null}
        </span>
        {showLeft ? <Bar title={r.title} frac={r.progress ?? 0} pct={pct(i)} enter={props.enter} plain head={false} /> : null}
        <span className="pp-line">
          <span>{!showLeft ? `${shortHours(r.playedMin)} played` : r.targetMin == null ? ofLine(r) : `${shortHours(r.playedMin)} / ${shortHours(r.targetMin)}`}</span>
          {i.game.steamPlaytimeMin != null ? <span title="Steam play time">{steamHours(i.game.steamPlaytimeMin)} on Steam</span> : null}
        </span>
      </button>
    );
  };
  const r = sel.row;
  const sf = useFacts(sel);
  const selLeft = props.showLeft && !sel.game.ongoing;
  return (
    <div ref={root} className="pp" data-open={picked ? "yes" : "no"} onKeyDown={key}>
      <nav className="pp-list" aria-label="Games on the go">
        {[...props.active.map(item), ...(props.held.length ? [<h2 key="hold" className="pl-group">On hold</h2>] : []), ...props.held.map(item)]}
      </nav>
      <section className="pp-main pn" aria-label={`Edit ${r.title}`}>
        <button type="button" className="btn ghost pp-back" onClick={() => props.setOpen(null)}>
          <Icon icon={ArrowLeft} /> Back to the list
        </button>
        <header className="pp-head">
          <GameArt game={sel.game} w={132} />
          <div>
            <h2>
              {r.title}
              {sel.game.ongoing ? <OngoingTag /> : null}
              {r.onHold ? <HoldTag /> : null}
            </h2>
            <p>{metaLine(r, props.today, selLeft)}</p>
            <p className="pp-prog">
              {ofLine(r, selLeft)}
              {selLeft && r.hoursLeftMin != null ? <> · <b>{<TimeLeft minutes={r.hoursLeftMin} />}</b> left</> : null}
            </p>
          </div>
        </header>
        <FactList item={sel} f={sf} today={props.today} wide />
        <PlaythroughEditor key={r.playthroughId} item={sel} today={props.today} />
      </section>
    </div>
  );
}

/** "3h" or "15h 39m": the compact left-hand figures. */
function shortHours(min: number): string {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/* ── C: Cards. A cover grid; a card flips into its editor and spans the row. ── */

type Phase = "front" | "out" | "back" | "backout";

function Card({ item, props, open }: { item: PlayingItem; props: LayoutProps; open: boolean }) {
  const r = item.row;
  const id = r.playthroughId;
  const { run, busy } = useRunAction();
  const f = useFacts(item);
  const showLeft = props.showLeft && !item.game.ongoing;
  const [phase, setPhase] = useState<Phase>(open ? "back" : "front");
  const animate = useRef(false);
  const face = useRef<HTMLButtonElement>(null);
  const done = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);

  useEffect(() => {
    if (open && (phase === "front" || phase === "backout")) {
      animate.current = true;
      setPhase("out");
    } else if (!open && (phase === "back" || phase === "out")) {
      animate.current = true;
      setPhase("backout");
    }
  }, [open, phase]);
  // The half-turn ends by its animation, with a timer as a backstop (no animation runs when the element is hidden).
  useEffect(() => {
    if (phase !== "out" && phase !== "backout") return;
    const t = setTimeout(() => setPhase(phase === "out" ? "back" : "front"), 420);
    return () => clearTimeout(t);
  }, [phase]);
  useEffect(() => {
    if (phase === "back" && animate.current) done.current?.focus({ preventScroll: true });
    if (phase === "front" && refocus.current) {
      face.current?.focus({ preventScroll: true });
      refocus.current = false;
    }
  }, [phase]);

  const next = (e: { target: EventTarget; currentTarget: EventTarget }) => {
    if (e.target === e.currentTarget) setPhase((p) => (p === "out" ? "back" : p === "backout" ? "front" : p));
  };
  const showBack = phase === "back" || phase === "backout";
  const quick = (m: number) => void run(() => actions.addSession(id, m), addedText(m, r.title));
  return (
    <article className={`pc${showBack ? " flipped" : ""}${r.onHold ? " held" : ""}`} data-phase={phase} data-anim={animate.current ? "1" : undefined} data-pt={id} aria-label={r.title}>
      {!showBack ? (
        <div className="pc-front" onAnimationEnd={next}>
          <button ref={face} type="button" className="pc-face" aria-label={`Edit ${r.title}`} aria-expanded={open} onClick={() => props.setOpen(id)}>
            <GameArt game={item.game} w={460} style={{ width: "100%" }} />
            <span className="pc-title">
              {r.title}
              {item.game.ongoing ? <OngoingTag /> : null}
              {r.onHold ? <HoldTag /> : null}
            </span>
            {showLeft ? <Bar title={r.title} frac={r.progress ?? 0} pct={pct(item)} enter={props.enter} plain /> : null}
            <span className="pc-sub">{[genreYear(f), r.platform].filter(Boolean).join(", ") || "\u00a0"}</span>
            <span className="pc-line">
              {showLeft ? (
                r.hoursLeftMin == null ? (
                  "No target time"
                ) : (
                  <>
                    <TimeLeft minutes={r.hoursLeftMin} /> <span>left</span>
                  </>
                )
              ) : (
                ofLine(r, false)
              )}
            </span>
            <span className="pc-facts">
              {f.steam ? <span title={`Steam play time, read ${f.steam.ago}`}>{steamHours(f.steam.min)} on Steam</span> : null}
              {f.ach ? <span>{f.ach.done} of {f.ach.total} achievements</span> : null}
              {r.estFinish ? <span>Done by {shortDate(r.estFinish, props.today)}</span> : null}
              <span>Last played {lastPlayedText(r, props.today)}</span>
            </span>
          </button>
          <div className="pc-quick">
            <button type="button" className="chip" disabled={busy} aria-label={`Add 30m to ${r.title}`} onClick={() => quick(30)}>
              +30m
            </button>
            <button type="button" className="chip" disabled={busy} aria-label={`Add 1h to ${r.title}`} onClick={() => quick(60)}>
              +1h
            </button>
          </div>
        </div>
      ) : (
        <div className="pc-back" onAnimationEnd={next}>
          <header className="pc-bhead">
            <GameArt game={item.game} w={96} />
            <h2>
              {r.title}
              {r.onHold ? <HoldTag /> : null}
            </h2>
            <button
              ref={done}
              type="button"
              className="btn"
              onClick={() => {
                refocus.current = true;
                props.setOpen(null);
              }}
            >
              Done
            </button>
          </header>
          <PlaythroughEditor item={item} today={props.today} />
        </div>
      )}
    </article>
  );
}

export function CardsLayout(props: LayoutProps) {
  const root = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || fromField(e)) return;
    if (e.key === "Escape" && props.openId != null && (e.target as HTMLElement).closest(".pc.flipped")) {
      e.preventDefault();
      props.setOpen(null);
    }
  };
  const card = (i: PlayingItem) => <Card key={i.row.playthroughId} item={i} props={props} open={props.openId === i.row.playthroughId} />;
  return (
    <div ref={root} onKeyDown={onKeyDown} role="group" aria-label="Games on the go">
      <div className="pc-grid">{[...props.active.map(card), ...(props.held.length ? [<h2 key="hold" className="pl-group">On hold</h2>] : []), ...props.held.map(card)]}</div>
    </div>
  );
}


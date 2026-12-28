import { AlertCircle, ArrowLeft, ChevronDown } from "lucide-react";
import { pluralize, runLengthText } from "@gt/core";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ago, lastPlayedText } from "../../lib/dates.ts";
import { storyText } from "../../lib/story.ts";
import { useGameDrawer } from "../../router.tsx";
import { GameArt, Icon } from "../ui.tsx";
import { PlaythroughEditor } from "./PlaythroughEditor.tsx";
import { fromField, metaLine, ofLine, openGameMenu } from "./layoutBits.tsx";
import { GameActions } from "./GameActions.tsx";
import { TargetsPreview } from "../achievements/TargetsPreview.tsx";
import { openAchievementsView } from "../achievements/targetActions.ts";
import { Bar, quietNote, TimeLeft, type PlayingItem } from "./parts.tsx";
import { FactList, genreYear, RowFacts, useFacts, type Facts } from "./facts.tsx";
import { joinMeta, PlatformLabel } from "../platforms/PlatformIcon.tsx";
import { SelMark, type PlaySelect } from "./select.tsx";
import { useArtTint } from "./useArtTint.ts";
import { useStyle } from "../../lib/theme.ts";
import { tintVar, useTint } from "../looks/handheld/useTint.ts";

export interface LayoutProps {
  /** Games being played, then games on hold, each already sorted. */
  active: PlayingItem[];
  held: PlayingItem[];
  today: string;
  /** The playthrough id in `?open=`, or null. */
  openId: number | null;
  setOpen: (id: number | null) => void;
  showProgress: boolean;
  enter: boolean;
  /** Select mode (for the bulk bar); absent or off means a click opens the editor. */
  select?: PlaySelect;
  /** The pinned game's id. It sorts first and says so. */
  pinned?: number | null;
  /** List only: bring a game to the top of the page (a click on its row). */
  onShow?: (gameId: number) => void;
  /** List only: keep the game on top where it is while something in the list is being used. */
  onKeep?: () => void;
}

const HoldTag = () => <span className="pl-tag">On hold</span>;
const OngoingTag = () => <span className="pl-tag ongoing">Ongoing</span>;
const PinTag = () => <span className="pl-tag">Pinned</span>;
const pct = (i: PlayingItem) => Math.round((i.row.progress ?? 0) * 100);

/** "About 14h 25m to beat" for the run on show, or null (no length known, or an ongoing game). */
const lengthOf = (i: PlayingItem, f: Facts) => runLengthText(i.playthrough, { ...i.game, hltbExtraMin: f.extra });

/** "Not played in 40 days", when a game has gone quiet. */
export function Note({ item }: { item: PlayingItem }) {
  const n = quietNote(item.row, item.game.ongoing);
  return n ? (
    <span className="pl-warn">
      <Icon icon={AlertCircle} /> {n}
    </span>
  ) : null;
}

/** The pane's and the card back's title: it opens the game's details, as the big title on the List layout does. */
function TitleButton({ item }: { item: PlayingItem }) {
  const drawer = useGameDrawer();
  return (
    <button type="button" className="pl-tbtn" onClick={() => drawer.open(item.row.gameId)}>
      {item.row.title}
    </button>
  );
}

/** Where a game stands, under its title in two panes and on the back of a card: the top card of the list shows the same. */
function Standing({ item, props }: { item: PlayingItem; props: LayoutProps }) {
  const r = item.row;
  const left = props.showProgress && !item.game.ongoing;
  const story = storyText(item.playthrough.storyMin);
  return (
    <>
      <p>{metaLine(r, props.today, left)}</p>
      <p className="pp-prog">
        {ofLine(r, left)}
        {!props.showProgress && r.lastPlayedOn ? `, last played ${ago(r.daysSincePlayed)}` : null}
        {left && r.targetMin != null && r.progress != null ? <> · {pct(item)}%</> : null}
        {left && r.hoursLeftMin != null ? <> · <b>{<TimeLeft minutes={r.hoursLeftMin} />}</b> left</> : null}
        {story ? <> · {story}</> : null}
      </p>
    </>
  );
}

/** Log time, the timer, Play on Steam and More, above the editor in the two-pane and card layouts. */
function QuickRow({ item, today }: { item: PlayingItem; today: string }) {
  const f = useFacts(item);
  return (
    <div className="pl-quick">
      <GameActions item={item} today={today} f={f} />
    </div>
  );
}

/** The achievements being gone for, with "Unlocked it" for those added by hand. */
const Goals = ({ gameId }: { gameId: number }) => (
  <div className="pl-goals">
    <TargetsPreview gameId={gameId} onOpenAll={() => openAchievementsView(gameId)} />
  </div>
);

/* ── A: List. Slim rows; a click shows the game on top, and the chevron unfolds its editor. ── */

function ListRow({ item, props, focusMe, clearFocus }: { item: PlayingItem; props: LayoutProps; focusMe: boolean; clearFocus: () => void }) {
  const r = item.row;
  const id = r.playthroughId;
  const sel = props.select?.on ? props.select : null;
  const picked = !!sel?.has(r.gameId);
  const open = props.openId === id && !sel;
  const chev = useRef<HTMLButtonElement>(null);
  const f = useFacts(item);
  const showProgress = props.showProgress && !item.game.ongoing;
  const length = props.showProgress ? null : lengthOf(item, f);
  const tint = useArtTint(item.game);
  // Each look shows the game's art its own way: Lamplight a wide picture on the page, Handheld a coloured cartridge spine.
  const style = useStyle();
  const spine = useTint(style === "handheld" ? item.game : null);
  const look = style === "handheld" ? { style: tintVar(spine) } : tint;
  const story = storyText(item.playthrough.storyMin);
  useEffect(() => {
    if (focusMe) {
      chev.current?.focus();
      clearFocus();
    }
  }, [focusMe, clearFocus]);
  return (
    <article className={`pl-item${open ? " open" : ""}${r.onHold ? " held" : ""}${picked ? " picked" : ""}`} aria-label={r.title} data-pt={id} data-game-id={r.gameId} {...look}>
      {sel ? <SelMark picked={picked} /> : null}
      <div className="pl-row">
        <button type="button" className={`pl-head${showProgress ? "" : " nl"}`} aria-pressed={sel ? picked : undefined} onClick={() => (sel ? sel.toggle(r.gameId) : props.onShow?.(r.gameId))}>
          {style === "lamplight" ? <GameArt game={item.game} variant="hero" className="pl-page-art" /> : <GameArt game={item.game} w={96} />}
          <span className="pl-main">
            <span className="pl-title">
              {r.title}
              {props.pinned === r.gameId ? <PinTag /> : null}
              {item.game.ongoing ? <OngoingTag /> : null}
              {r.onHold ? <HoldTag /> : null}
            </span>
            <span className="pl-meta">{joinMeta([genreYear(f), metaLine(r, props.today, showProgress)])}</span>
            {showProgress ? <Bar title={r.title} frac={r.progress ?? 0} pct={pct(item)} enter={props.enter} plain /> : null}
            <span className="pl-line">
              {showProgress ? ofLine(r) : `${ofLine(r, false)}${r.lastPlayedOn ? `, last played ${lastPlayedText(r, props.today)}` : ""}${length ? `, ${length.replace(/^A/, "a")}` : ""}`}
              {story ? <span className="story-mark">{story}</span> : null}
              <Note item={item} />
            </span>
          </span>
          <RowFacts f={f} row={r} lastPlayed={showProgress} />
          {showProgress ? (
            <span className="pl-left">
              <TimeLeft minutes={r.hoursLeftMin} />
              <span>{r.hoursLeftMin == null ? "no target time" : "left"}</span>
            </span>
          ) : null}
        </button>
        {sel ? null : (
          <div className="pl-acts">
            <button ref={chev} type="button" className="ibtn2 pl-exp" aria-expanded={open} aria-controls={`pl-ed-${id}`} aria-label={`Quick edit ${r.title}`} title="Quick edit" onClick={() => props.setOpen(open ? null : id)}>
              <Icon icon={ChevronDown} className="pl-chev" />
            </button>
            <button type="button" className="ibtn2 kebab pl-more" aria-haspopup="menu" aria-label={`More actions for ${r.title}`} onClick={openGameMenu}>
              <span className="kdots" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
      {open ? (
        <div id={`pl-ed-${id}`} className="pl-edit" role="region" aria-label={`Edit ${r.title}`}>
          <PlaythroughEditor item={item} today={props.today} />
        </div>
      ) : null}
    </article>
  );
}

/**
 * The quick editor for the game at the top of the List layout, which has no row of its own to unfold.
 * It takes focus when it opens; Escape or Done closes it.
 */
export function SoloEditor({ item, today, onClose }: { item: PlayingItem; today: string; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus({ preventScroll: true });
    box.current?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <div
      ref={box}
      className="pn pl-solo"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented || fromField(e) || !e.currentTarget.contains(e.target as HTMLElement)) return;
        e.preventDefault();
        onClose();
      }}
    >
      <div className="pl-solo-head">
        <h2>Quick edit</h2>
        <button type="button" className="btn ghost" onClick={onClose}>
          Done
        </button>
      </div>
      <PlaythroughEditor item={item} today={today} onBackToBacklog={onClose} />
    </div>
  );
}

/** Up and Down move between games. Enter presses the row (in the list it brings the game to the top), Escape closes an open editor. */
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
  if (!props.active.length && !props.held.length) return null;
  return (
    <div ref={root} className="pl-list" onKeyDown={onKeyDown} onFocusCapture={props.onKeep} onContextMenuCapture={props.onKeep} role="group" aria-label="Games on the go">
      {/* One flat list of keyed children, so a game moving to On hold keeps its editor state. */}
      {[
        ...(props.onShow && props.active.length ? [<h2 key="also" className="pl-group pl-also">Also playing</h2>] : []),
        ...props.active.map(row),
        ...(props.held.length ? [<h2 key="hold" className="pl-group">On hold</h2>] : []),
        ...props.held.map(row),
      ]}
    </div>
  );
}

/* ── B: Two panes. A compact list on the left, the selected game's editor on the right. ── */

function PaneItem({ item: i, props, on: current }: { item: PlayingItem; props: LayoutProps; on: boolean }) {
  const r = i.row;
  const choosing = props.select?.on ? props.select : null;
  const picked = !!choosing?.has(r.gameId);
  const on = !choosing && current;
  const showProgress = props.showProgress && !i.game.ongoing;
  const tint = useArtTint(i.game);
  return (
    <button type="button" className={`pp-item${on ? " on" : ""}${r.onHold ? " held" : ""}${picked ? " picked" : ""}`} data-pt={r.playthroughId} data-game-id={r.gameId} {...tint} aria-current={on ? "true" : undefined} aria-pressed={choosing ? picked : undefined} onClick={() => (choosing ? choosing.toggle(r.gameId) : props.setOpen(r.playthroughId))}>
      {choosing ? <SelMark picked={picked} /> : null}
      <span className="pp-title">
        {r.title}
        {props.pinned === r.gameId ? <PinTag /> : null}
        {i.game.ongoing ? <OngoingTag /> : null}
        {r.onHold ? <HoldTag /> : null}
      </span>
      {showProgress ? <Bar title={r.title} frac={r.progress ?? 0} pct={pct(i)} enter={props.enter} plain head={false} /> : null}
      <span className="pp-line">
        <span>{!showProgress ? `${shortHours(r.playedMin)} played` : r.targetMin == null ? ofLine(r) : `${shortHours(r.playedMin)} / ${shortHours(r.targetMin)}`}</span>
        {i.playthrough.storyMin != null ? <span>Story {shortHours(i.playthrough.storyMin)}</span> : null}
      </span>
    </button>
  );
}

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
  const item = (i: PlayingItem) => <PaneItem key={i.row.playthroughId} item={i} props={props} on={sel.row.playthroughId === i.row.playthroughId} />;
  const r = sel.row;
  const sf = useFacts(sel);
  const selTint = useArtTint(sel.game);
  return (
    <div ref={root} className="pp" data-open={picked && !props.select?.on ? "yes" : "no"} data-selecting={props.select?.on ? "" : undefined} onKeyDown={key}>
      <nav className="pp-list" aria-label="Games on the go">
        {[...props.active.map(item), ...(props.held.length ? [<h2 key="hold" className="pl-group">On hold</h2>] : []), ...props.held.map(item)]}
      </nav>
      <section className="pp-main pn" aria-label={`Edit ${r.title}`} {...selTint}>
        <button type="button" className="btn ghost pp-back" onClick={() => props.setOpen(null)}>
          <Icon icon={ArrowLeft} /> Back to the list
        </button>
        <header className="pp-head">
          <GameArt game={sel.game} w={132} />
          <div>
            <h2>
              <TitleButton item={sel} />
              {props.pinned === r.gameId ? <PinTag /> : null}
              {sel.game.ongoing ? <OngoingTag /> : null}
              {r.onHold ? <HoldTag /> : null}
            </h2>
            <Standing item={sel} props={props} />
          </div>
        </header>
        <QuickRow key={`q${r.playthroughId}`} item={sel} today={props.today} />
        <FactList item={sel} f={sf} today={props.today} wide />
        <Goals key={`g${r.playthroughId}`} gameId={r.gameId} />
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
  const f = useFacts(item);
  const showProgress = props.showProgress && !item.game.ongoing;
  const length = props.showProgress ? null : lengthOf(item, f);
  const tint = useArtTint(item.game);
  const choosing = props.select?.on ? props.select : null;
  const picked = !!choosing?.has(r.gameId);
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
  return (
    <article className={`pc${showBack ? " flipped" : ""}${r.onHold ? " held" : ""}${picked ? " picked" : ""}`} data-phase={phase} data-anim={animate.current ? "1" : undefined} data-pt={id} data-game-id={r.gameId} aria-label={r.title}>
      {!showBack ? (
        <div className="pc-front" onAnimationEnd={next} {...tint}>
          {choosing ? <SelMark picked={picked} /> : null}
          <button ref={face} type="button" className="pc-face" aria-label={choosing ? r.title : `Edit ${r.title}`} aria-expanded={choosing ? undefined : open} aria-pressed={choosing ? picked : undefined} onClick={() => (choosing ? choosing.toggle(r.gameId) : props.setOpen(id))}>
            <GameArt game={item.game} w={460} style={{ width: "100%" }} />
            <span className="pc-title">
              {r.title}
              {props.pinned === r.gameId ? <PinTag /> : null}
              {item.game.ongoing ? <OngoingTag /> : null}
              {r.onHold ? <HoldTag /> : null}
            </span>
            {showProgress ? <Bar title={r.title} frac={r.progress ?? 0} pct={pct(item)} enter={props.enter} plain /> : null}
            <span className="pc-sub">{joinMeta([genreYear(f), r.platform ? <PlatformLabel name={r.platform} /> : null]) ?? "\u00a0"}</span>
            <span className="pc-line">
              {showProgress ? (
                r.hoursLeftMin == null ? (
                  "No target time"
                ) : (
                  <>
                    <TimeLeft minutes={r.hoursLeftMin} /> <span>left{r.progress != null ? `, ${pct(item)}% done` : ""}</span>
                  </>
                )
              ) : (
                ofLine(r, false)
              )}
            </span>
            <span className="pc-facts">
              {item.playthrough.storyMin != null ? <span>{storyText(item.playthrough.storyMin)}</span> : null}
              {f.ach ? <span>{f.ach.done} of {pluralize(f.ach.total, "achievement")}</span> : null}
              <span>{r.lastPlayedOn ? `Last played ${lastPlayedText(r, props.today)}` : "Not played yet"}</span>
              {length ? <span>{length}</span> : null}
            </span>
          </button>
        </div>
      ) : (
        <div className="pc-back" onAnimationEnd={next} {...tint}>
          <header className="pc-bhead">
            <GameArt game={item.game} w={96} />
            <h2>
              <TitleButton item={item} />
              {props.pinned === r.gameId ? <PinTag /> : null}
              {item.game.ongoing ? <OngoingTag /> : null}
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
          <div className="pc-standing">
            <Standing item={item} props={props} />
          </div>
          <QuickRow item={item} today={props.today} />
          <FactList item={item} f={f} today={props.today} wide />
          <Goals gameId={r.gameId} />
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
  const card = (i: PlayingItem) => <Card key={i.row.playthroughId} item={i} props={props} open={props.openId === i.row.playthroughId && !props.select?.on} />;
  return (
    <div ref={root} onKeyDown={onKeyDown} role="group" aria-label="Games on the go">
      <div className="pc-grid">{[...props.active.map(card), ...(props.held.length ? [<h2 key="hold" className="pl-group">On hold</h2>] : []), ...props.held.map(card)]}</div>
    </div>
  );
}


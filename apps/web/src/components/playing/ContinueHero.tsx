import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useGameDrawer } from "../../router.tsx";
import { usePinned } from "../../lib/pin.ts";
import { useStyle } from "../../lib/theme.ts";
import { TargetsPreview } from "../achievements/TargetsPreview.tsx";
import { openAchievementsView } from "../achievements/targetActions.ts";
import { joinMeta, PlatformLabel } from "../platforms/PlatformIcon.tsx";
import { GameArt, IconButton } from "../ui.tsx";
import { FactList, HeroStats, useFacts } from "./facts.tsx";
import { GameActions } from "./GameActions.tsx";
import { defaultPick } from "./order.ts";
import { Note } from "./PlayLayouts.tsx";
import type { PlayingItem } from "./parts.tsx";
import { useArtTint } from "./useArtTint.ts";

/**
 * Which game the top of the List layout shows: the one you brought up, else the pinned one, else the most recently
 * played. A game whose editor is open in the list below is never picked on its own, so it can't leave the list from
 * under you while you edit it.
 */
export function useHero(items: PlayingItem[], openId: number | null) {
  const pinned = usePinned();
  // The game brought to the top; null follows the pin, or the most recent.
  const [sel, setSel] = useState<number | null>(null);
  const [focusReq, setFocusReq] = useState(0);
  const was = useRef(pinned);
  useEffect(() => {
    if (pinned != null && pinned !== was.current) setSel(null); // a new pin takes the top
    was.current = pinned;
  }, [pinned]);
  const pick = (list: PlayingItem[]) => list.find((i) => i.row.gameId === pinned) ?? defaultPick(list.filter((i) => !i.row.onHold), null) ?? list[0];
  const hero = items.find((i) => i.row.gameId === sel) ?? pick(items.filter((i) => i.row.playthroughId !== openId)) ?? pick(items);
  return {
    hero,
    focusReq,
    set: setSel,
    /** Keep the game on top where it is, while something further down is being used. */
    keep: () => {
      if (hero && sel !== hero.row.gameId) setSel(hero.row.gameId);
    },
    /** Bring a game to the top and move focus to it. */
    show: (gameId: number) => {
      setSel(gameId);
      setFocusReq((n) => n + 1);
    },
  };
}

/**
 * The top of the List layout: one game on the go, with everything about it. The others are listed under it.
 * Arrows, the keyboard (Left/Right while it has focus) or a swipe move between games; none of that changes the pin.
 */
export function ContinueHero({
  items,
  item,
  today,
  showProgress,
  focusReq,
  onGo,
  quick,
}: {
  items: PlayingItem[];
  item: PlayingItem;
  today: string;
  showProgress: boolean;
  focusReq: number;
  onGo: (gameId: number) => void;
  quick: { open: boolean; toggle: () => void };
}) {
  const pinned = usePinned();
  const [dir, setDir] = useState<"next" | "prev" | null>(null);
  const idx = Math.max(0, items.findIndex((i) => i.row.gameId === item.row.gameId));
  const n = items.length;
  const touch = useRef<{ x: number; y: number } | null>(null);
  const root = useRef<HTMLElement>(null);
  const tint = useArtTint(item.game);

  // A row further down was chosen: show the top of this card and move there.
  useEffect(() => {
    const el = root.current;
    if (!focusReq || !el) return;
    setDir(null);
    el.querySelector<HTMLElement>(".hero-title button")?.focus({ preventScroll: true });
    const top = el.getBoundingClientRect().top;
    if (top < 56 || top > window.innerHeight / 2) el.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [focusReq]);

  const go = (step: number) => {
    if (n < 2) return;
    setDir(step > 0 ? "next" : "prev");
    onGo(items[(((idx + step) % n) + n) % n]!.row.gameId);
  };
  const onKey = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const t = e.target as HTMLElement;
    if (!e.currentTarget.contains(t)) return; // keys from a dialog that React bubbles through its portal
    if (t.closest("input, textarea, select, [contenteditable='true'], [role='combobox'], [role='listbox']")) return;
    if (e.key === "ArrowRight") go(1);
    else if (e.key === "ArrowLeft") go(-1);
    else return;
    e.preventDefault();
  };

  return (
    <section
      ref={root}
      className="hero"
      {...tint}
      aria-roledescription={n > 1 ? "carousel" : undefined}
      aria-label="Continue playing"
      tabIndex={n > 1 ? 0 : -1}
      onKeyDown={onKey}
      onTouchStart={(e) => {
        const t = e.touches[0];
        touch.current = t ? { x: t.clientX, y: t.clientY } : null;
      }}
      onTouchEnd={(e) => {
        const s = touch.current, t = e.changedTouches[0];
        touch.current = null;
        if (!s || !t) return;
        const dx = t.clientX - s.x, dy = t.clientY - s.y;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
      }}
    >
      <div className="hero-bar">
        <p className="hero-kicker">{item.row.gameId === pinned ? "Pinned game" : "Continue playing"}</p>
        {n > 1 ? (
          <div className="hero-nav">
            <IconButton icon={ChevronLeft} label="Previous game" onClick={() => go(-1)} />
            <span className="hero-count" aria-live="polite">{idx + 1} of {n}</span>
            <IconButton icon={ChevronRight} label="Next game" onClick={() => go(1)} />
          </div>
        ) : null}
      </div>
      <Slide key={item.row.gameId} item={item} today={today} showProgress={showProgress} dir={dir} label={`${idx + 1} of ${n}`} onPin={() => onGo(item.row.gameId)} quick={quick} />
    </section>
  );
}

function Slide({ item, today, showProgress, dir, label, onPin, quick }: { item: PlayingItem; today: string; showProgress: boolean; dir: "next" | "prev" | null; label: string; onPin: () => void; quick: { open: boolean; toggle: () => void } }) {
  const r = item.row;
  const drawer = useGameDrawer();
  const f = useFacts(item);
  const left = showProgress && !item.game.ongoing;
  // Lamplight hangs the big art across the top of the card, with the title over its faded foot.
  const lamp = useStyle() === "lamplight";
  const meta = joinMeta([f.genre, f.year, r.platform ? <PlatformLabel name={r.platform} /> : null]);
  return (
    <div className={`hero-slide${dir ? ` from-${dir}` : ""}`} role="group" aria-roledescription="slide" aria-label={`${r.title}, ${label}`} data-game-id={r.gameId} data-pt={r.playthroughId}>
      <button type="button" className="hero-art" tabIndex={-1} aria-hidden="true" onClick={() => drawer.open(r.gameId)}>
        {lamp ? <GameArt game={item.game} variant="hero" /> : <GameArt game={item.game} w={420} style={{ width: "100%" }} />}
      </button>
      <div className="hero-body">
        <h2 className="hero-title">
          <button type="button" onClick={() => drawer.open(r.gameId)}>
            {r.title}
          </button>
        </h2>
        {item.game.ongoing || r.onHold ? (
          <p className="hero-tags">
            {item.game.ongoing ? <span className="pl-tag ongoing">Ongoing</span> : null}
            {r.onHold ? <span className="pl-tag">On hold</span> : null}
          </p>
        ) : null}
        {meta ? <p className="hero-meta">{meta}</p> : null}
        <HeroStats item={item} f={f} today={today} showProgress={left} />
        <Note item={item} />
      </div>
      <aside className="hero-side" aria-label={`About ${r.title}`}>
        <FactList item={item} f={f} today={today} head={false} />
        <TargetsPreview gameId={r.gameId} onOpenAll={() => openAchievementsView(r.gameId)} />
      </aside>
      <div className="hero-act">
        <GameActions item={item} today={today} f={f} full onPin={onPin} quick={quick} />
      </div>
    </div>
  );
}

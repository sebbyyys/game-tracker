import { BookOpen, ChevronLeft, ChevronRight, Check, Pencil } from "lucide-react";
import { useRef, useState } from "react";
import { useGameDrawer } from "../../router.tsx";
import { setPinned, usePinned } from "../../lib/pin.ts";
import { useStyle } from "../../lib/theme.ts";
import { TimerButton } from "../time/TimerButton.tsx";
import { LogTimeDialog } from "../actions/LogTimeDialog.tsx";
import { MarkCompleteDialog } from "../actions/MarkCompleteDialog.tsx";
import { StoryDialog } from "../actions/StoryDialog.tsx";
import { storyAction } from "../../lib/story.ts";
import { TargetsPreview } from "../achievements/TargetsPreview.tsx";
import { openAchievementsView } from "../achievements/targetActions.ts";
import { useEditGame } from "../editor/store.ts";
import { GameArt, Icon, IconButton } from "../ui.tsx";
import { defaultPick } from "./order.ts";
import { useArtTint } from "./useArtTint.ts";
import type { PlayingItem } from "./parts.tsx";
import { FactList, HeroStats, LinkIcons, useFacts } from "./facts.tsx";
import { PinIcon, StartIcon, TimeIcon } from "../icons/OwnIcon.tsx";

/**
 * The top of Now playing: one slide per game on the go. It starts on the pinned game, else the one played most recently.
 * Arrows, the keyboard (Left/Right while it has focus), a swipe or the cover strip move between games; none of that changes the pin.
 * Each slide has game time, progress, last played and achievements, the next achievements going for, and the quick actions.
 */
export function ContinueHero({ items, today, showProgress }: { items: PlayingItem[]; today: string; showProgress: boolean }) {
  const pinned = usePinned();
  const def = defaultPick(items, pinned);
  // The game the visitor moved to; null follows the default (the pin, or the most recent), also when the data changes.
  const [sel, setSel] = useState<number | null>(null);
  const [dir, setDir] = useState<"next" | "prev" | null>(null);
  const idx = Math.max(0, items.findIndex((i) => i.row.gameId === (sel ?? def?.row.gameId)));
  const item = items[idx];
  const n = items.length;
  const touch = useRef<{ x: number; y: number } | null>(null);
  const tint = useArtTint(item?.game);

  if (!item) return null;
  const go = (to: number) => {
    const next = ((to % n) + n) % n;
    if (next === idx) return;
    setDir(to > idx || (to === 0 && idx === n - 1) ? "next" : "prev");
    setSel(items[next]!.row.gameId);
  };
  const jump = (to: number) => {
    setDir(to > idx ? "next" : "prev");
    setSel(items[to]!.row.gameId);
  };
  const onKey = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const t = e.target as HTMLElement;
    if (!e.currentTarget.contains(t)) return; // keys from a dialog that React bubbles through its portal
    if (t.closest("input, textarea, select, [contenteditable='true'], [role='combobox'], [role='listbox']")) return;
    if (e.key === "ArrowRight") go(idx + 1);
    else if (e.key === "ArrowLeft") go(idx - 1);
    else return;
    e.preventDefault();
  };

  return (
    <section
      className="hero"
      {...tint}
      aria-roledescription="carousel"
      aria-label="Continue playing"
      tabIndex={0}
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
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) go(idx + (dx < 0 ? 1 : -1));
      }}
    >
      <div className="hero-bar">
        <p className="hero-kicker">{item.row.gameId === pinned ? "Pinned game" : "Continue playing"}</p>
        <div className="hero-nav">
          <IconButton icon={ChevronLeft} label="Previous game" onClick={() => go(idx - 1)} />
          <span className="hero-count" aria-live="polite">{idx + 1} of {n}</span>
          <IconButton icon={ChevronRight} label="Next game" onClick={() => go(idx + 1)} />
        </div>
      </div>
      <Slide key={item.row.gameId} item={item} today={today} showProgress={showProgress} dir={dir} pinned={item.row.gameId === pinned} label={`${idx + 1} of ${n}`} />
      <ul className="hero-strip" aria-label="Games on the go">
        {items.map((it, i) => (
          <li key={it.row.gameId}>
            <button type="button" className="hero-thumb" aria-current={i === idx ? "true" : undefined} aria-label={`Show ${it.row.title}`} title={it.row.title} onClick={() => (i === idx ? undefined : jump(i))}>
              <GameArt game={it.game} w={64} />
              {it.row.gameId === pinned ? (
                <span className="hero-thumb-pin" aria-label="Pinned"><Icon icon={PinIcon} size={11} /></span>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Slide({ item, today, showProgress, dir, pinned, label }: { item: PlayingItem; today: string; showProgress: boolean; dir: "next" | "prev" | null; pinned: boolean; label: string }) {
  const r = item.row;
  const drawer = useGameDrawer();
  const edit = useEditGame();
  const f = useFacts(item);
  const [completing, setCompleting] = useState(false);
  const [logging, setLogging] = useState(false);
  const [story, setStory] = useState(false);
  const left = showProgress && !item.game.ongoing;
  // Lamplight hangs the big art across the top of the card, with the title over its faded foot.
  const lamp = useStyle() === "lamplight";
  return (
    <div className={`hero-slide${dir ? ` from-${dir}` : ""}`} role="group" aria-roledescription="slide" aria-label={`${r.title}, ${label}`} data-game-id={r.gameId}>
      <button type="button" className="hero-art" tabIndex={-1} aria-hidden="true" onClick={() => drawer.open(r.gameId)}>
        {lamp ? <GameArt game={item.game} variant="hero" /> : <GameArt game={item.game} w={420} style={{ width: "100%" }} />}
      </button>
      <div className="hero-body">
        <h2 className="hero-title">
          <button type="button" onClick={() => drawer.open(r.gameId)}>
            {r.title}
          </button>
        </h2>
        <HeroStats item={item} f={f} today={today} showProgress={left} />
        <div className="hero-act">
          {item.game.steamAppId ? (
            <a className="btn primary" href={`steam://run/${item.game.steamAppId}`}>
              <Icon icon={StartIcon} small /> Play on Steam
            </a>
          ) : null}
          <button type="button" className="btn" onClick={() => edit(r.gameId, "play")}>
            <Icon icon={Pencil} /> Edit
          </button>
          <button type="button" className="btn" onClick={() => setLogging(true)}>
            <Icon icon={TimeIcon} small /> Log time
          </button>
          <TimerButton gameId={r.gameId} title={r.title} />
          <button type="button" className="btn ghost" onClick={() => drawer.open(r.gameId)}>
            Details
          </button>
          <button type="button" className="btn ghost" onClick={() => setCompleting(true)}>
            <Icon icon={Check} /> Mark complete
          </button>
          <button type="button" className="btn ghost" onClick={() => setStory(true)}>
            <Icon icon={BookOpen} /> {storyAction(item.playthrough)}
          </button>
          <button type="button" className="btn ghost hero-pin" aria-pressed={pinned} onClick={() => setPinned(pinned ? null : r.gameId)} title={pinned ? "Pinned. Click to unpin." : "Show this game first every time"}>
            <Icon icon={PinIcon} small /> Pin to top
          </button>
        </div>
      </div>
      <aside className="hero-side" aria-label={`About ${r.title}`}>
        <FactList item={item} f={f} today={today} />
        <TargetsPreview gameId={r.gameId} onOpenAll={() => openAchievementsView(r.gameId)} />
        <LinkIcons f={f} title={r.title} />
      </aside>
      {logging ? <LogTimeDialog playthroughId={item.playthrough.id} title={r.title} onClose={() => setLogging(false)} /> : null}
      {completing ? <MarkCompleteDialog game={item.game} playthrough={item.playthrough} playedMin={item.row.playedMin} today={today} onClose={() => setCompleting(false)} /> : null}
      {story ? <StoryDialog game={item.game} playthrough={item.playthrough} today={today} onClose={() => setStory(false)} /> : null}
    </div>
  );
}

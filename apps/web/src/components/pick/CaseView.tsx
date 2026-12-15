import { Package, Volume2, VolumeX } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { formatDuration } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import { playOpen, playReveal, playTick, setSoundEnabled, soundEnabled, stopSounds, subscribeSound, tickAllowed, unlockAudio } from "../../lib/caseSounds.ts";
import { useGameIndex, useSettings } from "../../lib/queries.ts";
import type { GameIndexItem } from "../../lib/types.ts";
import type { DialogGame } from "../actions/shared.tsx";
import { StartPlayingDialog } from "../actions/StartPlayingDialog.tsx";
import { bucketColor, shortBucket } from "../backlog/shared.tsx";
import { GameArt } from "../GameArt.tsx";
import { preloadGameDrawer } from "../GameDrawer.tsx";
import { EmptyState, Icon, IconButton, Skeleton } from "../ui.tsx";
import { bezierAt, buildReel, chanceText, secureRandom, weightedIndex, WIN_INDEX, type CaseGame } from "./case-logic.ts";
import { useCasePool } from "./useCasePool.ts";
import "../../styles/case.css";

const EASE = "cubic-bezier(.08,.75,.12,1)";
const SPIN_MS = 5600;
const START_INDEX = 2;
const IDLE_INDEX = 20;
const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

type Phase = "idle" | "preparing" | "spinning" | "done";

/** "Open a case": a reel of game cards that spins and slows to a stop on the winner. Filters come from the Pick dialog. */
export function CaseView({ minutes, tag, linux = false, onOpenGame, onClose }: { minutes: number | null; tag: string; linux?: boolean; onOpenGame: (id: number) => void; onClose: () => void }) {
  const [wishlist, setWishlist] = useState(false);
  const pool = useCasePool({ minutes: minutes ?? undefined, tag: tag || undefined, wishlist, linux });
  const settings = useSettings();
  const indexQ = useGameIndex();
  const index = useMemo(() => new Map((indexQ.data ?? []).map((g) => [g.id, g])), [indexQ.data]);
  const { run, busy } = useRunAction();
  const soundOn = useSyncExternalStore(subscribeSound, soundEnabled, () => true);

  const [phase, setPhase] = useState<Phase>("idle");
  const [reel, setReel] = useState<CaseGame[]>([]);
  const [job, setJob] = useState(0);
  const [boughtIds, setBoughtIds] = useState<ReadonlySet<number>>(new Set());
  const [starting, setStarting] = useState<DialogGame | null>(null);
  const [summary, setSummary] = useState<{ winner: CaseGame; total: number } | null>(null);

  const viewRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const animRef = useRef<Animation | null>(null);
  const landing = useRef(0); // px from the winner card's centre where the marker lands
  const primaryRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const resultRef = useRef<HTMLElement>(null);

  const games = pool.data?.games ?? [];
  const total = pool.data?.totalWeight ?? 0;
  const top = games[0];
  const color = (b: string | null) => bucketColor(settings.data, b) ?? "var(--text3)";

  const centreOn = useCallback((i: number, offset = 0) => {
    const view = viewRef.current;
    const card = trackRef.current?.children[i] as HTMLElement | undefined;
    if (!view || !card || !trackRef.current) return 0;
    const x = view.clientWidth / 2 - (card.offsetLeft + card.offsetWidth / 2 + offset);
    trackRef.current.style.transform = `translateX(${x}px)`;
    return x;
  }, []);

  // Idle: a preview strip from the pool, so the reel is there (and sized) before it is opened.
  const poolKey = games.map((g) => g.gameId).join();
  useEffect(() => {
    if (phase !== "idle") return;
    if (games.length === 0) return void setReel([]);
    setReel(buildReel(games, games[weightedIndex(games.map((g) => g.weight))]!));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poolKey, phase]);
  useLayoutEffect(() => {
    if (phase === "idle") centreOn(IDLE_INDEX);
    else if (phase === "preparing") centreOn(START_INDEX);
  }, [reel, phase, centreOn]);

  const open = () => {
    if (games.length === 0 || phase === "preparing" || phase === "spinning") return;
    const winner = games[weightedIndex(games.map((g) => g.weight))]!;
    animRef.current?.cancel();
    stopSounds();
    unlockAudio();
    setSummary({ winner, total });
    setReel(buildReel(games, winner));
    setPhase("preparing");
    setJob((n) => n + 1);
  };

  // Once the new strip is in the DOM: preload its art (briefly), then spin, or just land when motion is reduced.
  useEffect(() => {
    if (job === 0 || !summary) return;
    let dead = false;
    let raf = 0;
    const win = WIN_INDEX;
    (async () => {
      await settleArt(trackRef.current);
      if (dead) return;
      const view = viewRef.current;
      const track = trackRef.current;
      if (!view || !track) return;
      const cards = Array.from(track.children) as HTMLElement[];
      const winCard = cards[win];
      if (!winCard) return;
      const w = winCard.offsetWidth;
      landing.current = (secureRandom() * 2 - 1) * w * 0.36;
      const centreX = (i: number, off: number) => view.clientWidth / 2 - (cards[i]!.offsetLeft + cards[i]!.offsetWidth / 2 + off);
      const to = centreX(win, landing.current);
      if (calm()) {
        track.style.transform = `translateX(${to}px)`;
        playReveal();
        setPhase("done");
        return;
      }
      const from = centreX(START_INDEX, 0);
      track.style.transform = `translateX(${from}px)`;
      track.style.willChange = "transform";
      const anim = track.animate([{ transform: `translateX(${from}px)` }, { transform: `translateX(${to}px)` }], { duration: SPIN_MS, easing: EASE, fill: "forwards" });
      animRef.current = anim;
      setPhase("spinning");
      playOpen();
      let lastTick = -1;
      const step = cards[1]!.offsetLeft - cards[0]!.offsetLeft;
      let last = -1;
      let n = 0;
      const marker = view.querySelector<HTMLElement>(".cs-marker");
      // A card crossing the marker nudges the marker only (one element), and the position is read every other frame.
      const tick = () => {
        if (n++ % 2 === 0) {
          // The position comes from the animation clock and the easing curve, so no style or layout is read.
          const x = from + (to - from) * bezierAt(0.08, 0.75, 0.12, 1, Math.min(1, Number(anim.currentTime ?? 0) / SPIN_MS));
          const i = Math.max(0, Math.min(cards.length - 1, Math.floor((view.clientWidth / 2 - x) / step)));
          if (i !== last) {
            if (last >= 0) marker?.animate([{ scale: "2.4 1" }, { scale: "1 1" }], { duration: 110, easing: "ease-out" });
            if (last >= 0 && tickAllowed(performance.now(), lastTick)) {
              lastTick = performance.now();
              playTick();
            }
            last = i;
          }
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
      const finish = () => {
        cancelAnimationFrame(raf);
        track.style.transform = `translateX(${to}px)`;
        track.style.willChange = "";
        anim.cancel();
        animRef.current = null;
        if (!dead) {
          playReveal();
          setPhase("done");
        }
      };
      anim.onfinish = finish;
    })();
    return () => {
      dead = true;
      cancelAnimationFrame(raf);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job]);

  useEffect(
    () => () => {
      animRef.current?.cancel();
      stopSounds();
    },
    [],
  );

  const skip = useCallback(() => animRef.current?.finish(), []);
  // Space or Enter skips the spin, wherever focus is.
  useEffect(() => {
    if (phase !== "spinning") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        skip();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [phase, skip]);

  // Keep the stop centred when the dialog is resized (a phone turned round).
  useEffect(() => {
    if (phase !== "done" && phase !== "idle") return;
    const onResize = () => {
      if (phase === "done") centreOn(WIN_INDEX, landing.current);
      else centreOn(IDLE_INDEX);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [phase, centreOn]);

  // A result arrived: move focus onto its main action so the keyboard carries on from there.
  useEffect(() => {
    if (phase !== "done") return;
    primaryRef.current?.focus({ preventScroll: true });
    resultRef.current?.scrollIntoView({ block: "nearest", behavior: calm() ? "auto" : "smooth" });
  }, [phase]);

  // "Open another" removes the button that had focus: keep the keyboard on the new spin's button.
  useEffect(() => {
    if (phase === "preparing" && !rootRef.current?.contains(document.activeElement)) rootRef.current?.querySelector<HTMLElement>(".cs-main")?.focus({ preventScroll: true });
  }, [phase]);

  // The pool changed under a finished result (another filter): back to the preview.
  useEffect(() => {
    if (phase === "done") setPhase("idle");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [minutes, tag, wishlist]);

  const winner = summary?.winner;
  const done = phase === "done" && winner !== undefined;
  const owned = winner ? winner.owned || boughtIds.has(winner.gameId) : false;
  const art = winner ? index.get(winner.gameId) : undefined;
  const busyReel = phase === "preparing" || phase === "spinning";
  const topChance = top ? chanceText(top.weight, total) : "";

  return (
    <div className="cs" ref={rootRef}>
      <div className="cs-opts">
        <label className="check">
          <input type="checkbox" checked={wishlist} onChange={(e) => setWishlist(e.target.checked)} disabled={busyReel} /> Include wishlist
        </label>
        <IconButton icon={soundOn ? Volume2 : VolumeX} label={soundOn ? "Mute sounds" : "Turn sounds on"} aria-pressed={!soundOn} onClick={() => setSoundEnabled(!soundOn)} />
      </div>

      {pool.isPending ? (
        <Skeleton rows={1} height={150} />
      ) : pool.isError ? (
        <EmptyState title="Couldn't load the case." action={<button type="button" className="btn" onClick={() => void pool.refetch()}>Try again</button>}>
          Check that the server is running.
        </EmptyState>
      ) : games.length === 0 ? (
        <EmptyState title="The case is empty.">
          {tag
            ? `No games tagged "${tag}" match these filters. Pick another tag or choose "Any tag".`
            : minutes !== null
              ? `No ${wishlist ? "" : "owned "}backlog game has a main story that fits ${formatDuration(minutes)}. Choose a longer time or "No limit".`
              : wishlist
                ? "Your backlog is empty. Add a game first."
                : "There are no owned games in your backlog. Add a game, or include the wishlist."}
        </EmptyState>
      ) : (
        <>
          <p className="cs-sum">
            <strong>{games.length === 1 ? "1 game in the case" : `${games.length} games in the case`}</strong>
            {games.length > 1 ? `. Best odds are ${topChance} for ${top!.title}.` : "."}
          </p>

          <div className="cs-stage" data-phase={phase}>
            <div className="cs-view" ref={viewRef} onClick={busyReel ? skip : undefined}>
              <div className="cs-track" ref={trackRef} aria-hidden="true">
                {reel.map((g, i) => (
                  <ReelCard key={`${job}-${i}`} g={g} art={index.get(g.gameId)} color={color(g.bucket)} win={done && i === WIN_INDEX} />
                ))}
              </div>
              <div className="cs-marker" aria-hidden="true" />
            </div>
          </div>

          <div className="cs-act">
            {busyReel ? (
              <button type="button" className="btn lg cs-main" onClick={skip} aria-busy={phase === "preparing"}>
                {phase === "preparing" ? "Getting the case ready" : "Skip"}
              </button>
            ) : !done ? (
              <button type="button" className="btn primary lg cs-main" onClick={open}>
                <Icon icon={Package} /> Open case
              </button>
            ) : null}
          </div>
        </>
      )}

      <div className="sr-only" role="status" aria-live="polite">
        {done && winner ? `Opened ${winner.title}. ${chanceText(winner.weight, summary!.total)} chance.` : busyReel ? "Opening the case." : ""}
      </div>

      {done && winner && summary ? (
        <section className="cs-result" ref={resultRef} aria-label="Result" style={{ "--rc": color(winner.bucket) } as CSSProperties}>
          <div className="cs-rtop">
            <h3 className="cs-rtitle">{winner.title}</h3>
            {!owned ? <span className="cs-wish">Wishlist</span> : null}
          </div>
          <p className="cs-rmeta">
            <span className="cs-dot" aria-hidden="true" />
            {winner.bucket ? `${shortBucket(winner.bucket)}, ` : "Length unknown, "}
            {winner.hltbMainMin !== null ? `about ${formatDuration(winner.hltbMainMin)} for the main story. ` : "no time estimate yet. "}
            {chanceText(winner.weight, summary.total)} chance.
          </p>
          <div className="cs-ract">
            {owned ? (
              <button type="button" ref={primaryRef} className="btn primary lg" onClick={() => setStarting({ id: winner.gameId, title: winner.title, artVersion: art?.artVersion, artKinds: art?.artKinds })}>
                Start playing
              </button>
            ) : (
              <button
                type="button"
                ref={primaryRef}
                className="btn primary lg"
                disabled={busy}
                onClick={() => void run(() => actions.updateGame(winner.gameId, { owned: true }), `Marked ${winner.title} as bought.`).then((r) => r && setBoughtIds((s) => new Set(s).add(winner.gameId)))}
              >
                Mark as bought
              </button>
            )}
            <button type="button" className="btn lg" onClick={() => onOpenGame(winner.gameId)} onPointerEnter={preloadGameDrawer} onFocus={preloadGameDrawer}>
              Open details
            </button>
            <button type="button" className="btn ghost lg" onClick={open}>
              Open another
            </button>
          </div>
        </section>
      ) : null}
      {starting ? <StartPlayingDialog game={starting} onClose={() => setStarting(null)} onDone={onClose} /> : null}
    </div>
  );
}

function ReelCard({ g, art, color, win }: { g: CaseGame; art: GameIndexItem | undefined; color: string; win: boolean }) {
  const game = { id: g.gameId, title: g.title, artVersion: art?.artVersion, artKinds: art?.artKinds };
  return (
    <div className={`cs-card${win ? " is-win" : ""}`} style={{ "--rc": color } as CSSProperties}>
      <GameArt game={game} variant="card" />
      <span className="cs-stripe" aria-hidden="true" />
      <span className="cs-name">{g.title}</span>
    </div>
  );
}

/** The strip's images load eagerly (they sit far off screen, where lazy loading would wait) and decode before the spin, so none decodes mid-spin. Bounded, so a slow image never stalls the spin. */
function settleArt(track: HTMLElement | null): Promise<void> {
  const imgs = Array.from(track?.querySelectorAll("img") ?? []);
  for (const img of imgs) img.loading = "eager";
  const jobs = imgs.map((img) => img.decode().catch(() => undefined));
  return Promise.race([Promise.all(jobs).then(() => undefined), new Promise<void>((res) => setTimeout(res, 1500))]);
}

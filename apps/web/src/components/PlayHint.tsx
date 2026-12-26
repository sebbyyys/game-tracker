import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useLayoutEffect, useEffect, useRef, useState, type RefObject } from "react";
import { closeHints, hintText, isClosed, useClosedHints, useHintsOnPage, usePlayHints, type PlayHint } from "../lib/play-hints.ts";
import { useGameIndex } from "../lib/queries.ts";
import { playCue } from "../lib/sound/cue.ts";
import { acceptSuggestion, addUntracked, dismissSuggestion, dismissUntracked, ignoreUntracked } from "../lib/suggestions.ts";
import { toast } from "../lib/undo.ts";
import { daysText } from "./actions/WaitingRow.tsx";
import { GameArt } from "./GameArt.tsx";
import { Icon } from "./ui.tsx";
import "../styles/play-hint.css";

const localToday = () => new Date().toLocaleDateString("sv");

/** Add it (or continue / new run for a game with runs) and Not now; for a game that isn't tracked, Never too. */
export function HintActions({ hint, className = "ph-actions" }: { hint: PlayHint; className?: string }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const s = hint.suggestion;
  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
    await qc.invalidateQueries({ queryKey: ["data"] });
    setBusy(false);
  };
  const start = (mode?: "continue" | "new") =>
    act(async () => {
      const m = s ? await acceptSuggestion(s.id, mode) : await addUntracked(hint.appId);
      toast(`Started ${hint.title}`, { activityId: m.activityId ?? undefined });
      playCue({ moments: ["start"] });
    });
  const notNow = () => act(async () => void (s ? await dismissSuggestion(s.id) : await dismissUntracked(hint.appId)));
  const never = (appId: number) =>
    act(async () => {
      const m = await ignoreUntracked(appId);
      toast(`${hint.title} won't be offered again`, { activityId: m.activityId });
    });
  const continues = s?.payload.runMode === "continue" && s.payload.runLabel;
  const quiet = (
    <>
      <button type="button" className="btn ghost" disabled={busy} onClick={() => void notNow()}>
        Not now
      </button>
      {hint.appId !== undefined ? (
        <button type="button" className="btn ghost" disabled={busy} onClick={() => void never(hint.appId)}>
          Never for this game
        </button>
      ) : null}
    </>
  );
  return (
    <div className={className}>
      {s?.payload.hasRuns ? (
        <>
          {s.payload.runLabel ? (
            <button type="button" className={continues ? "btn primary" : "btn"} disabled={busy} onClick={() => void start("continue")}>
              Continue {s.payload.runLabel}
            </button>
          ) : null}
          <button type="button" className={continues ? "btn" : "btn primary"} disabled={busy} onClick={() => void start("new")}>
            Start a new run
          </button>
        </>
      ) : (
        <button type="button" className="btn primary" disabled={busy} onClick={() => void start()}>
          Add it
        </button>
      )}
      {/* More than two won't fit one row of the card: the quiet ones get their own. */}
      {hint.appId !== undefined || s?.payload.hasRuns ? <div className="ph-quiet">{quiet}</div> : quiet}
    </div>
  );
}

/** The hint on the game's own page. */
export function GamePlayHint({ gameId }: { gameId: number }) {
  const hint = usePlayHints().find((h) => h.suggestion?.gameId === gameId);
  if (!hint) return null;
  const today = localToday();
  return (
    <div className="ph-inline">
      <p className="ph-text">{hintText(hint, today, false)}</p>
      {hint.days.length ? <p className="ph-days">{daysText(hint.days, today)}</p> : null}
      <HintActions hint={hint} />
    </div>
  );
}

/** Something on screen the card must not sit on: a dialog, the game window, a bar of buttons at the foot of the page. */
// (.sv-apply is also a button among the saved views, hence the tag names.)
const IN_THE_WAY = 'dialog[open], [role="dialog"], div.bbar, div.st-bar, div.sv-apply';

function useInTheWay() {
  const [blocked, setBlocked] = useState(() => !!document.querySelector(IN_THE_WAY));
  useEffect(() => {
    const check = () => setBlocked(!!document.querySelector(IN_THE_WAY));
    check();
    const watch = new MutationObserver(check);
    watch.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["open"] });
    return () => watch.disconnect();
  }, []);
  return blocked;
}

/** Lifts the card above the toasts while they would cover it (their Undo must stay in reach). */
function useAboveToasts(card: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const el = card.current;
    const stack = document.querySelector<HTMLElement>(".toasts");
    if (!el || !stack) return;
    const place = () => {
      el.style.removeProperty("--ph-lift");
      const t = stack.getBoundingClientRect();
      const c = el.getBoundingClientRect();
      if (t.height > 0 && c.height > 0 && t.left < c.right && t.right > c.left && t.top < c.bottom) el.style.setProperty("--ph-lift", `${Math.ceil(c.bottom - t.top)}px`);
    };
    const watch = new ResizeObserver(place);
    watch.observe(stack);
    watch.observe(el);
    window.addEventListener("resize", place);
    return () => {
      watch.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [card]);
}

function Card({ hints, all, more }: { hints: PlayHint[]; all: PlayHint[]; more: "/" | "/playing" }) {
  const ref = useRef<HTMLDivElement>(null);
  const blocked = useInTheWay();
  useAboveToasts(ref);
  const index = useGameIndex();
  const hint = hints[0]!;
  const today = localToday();
  const rest = hints.length - 1;
  const gameId = hint.suggestion?.gameId;
  const art = index.data?.find((g) => g.id === gameId) ?? { id: gameId ?? 0, title: hint.title };
  return (
    <div ref={ref} className="ph-card reveal" hidden={blocked}>
      <GameArt game={art} w={48} />
      <div className="ph-body">
        <p className="ph-text">{hintText(hint, today)}</p>
        {hint.days.length ? <p className="ph-days">{daysText(hint.days, today)}</p> : null}
        <HintActions key={hint.key} hint={hint} />
        {rest > 0 ? (
          <Link to={more} className="ph-more">
            and {rest} more
          </Link>
        ) : null}
      </div>
      <button type="button" className="ibtn ph-close" aria-label="Close" onClick={() => closeHints(hints, all)}>
        <Icon icon={X} />
      </button>
    </div>
  );
}

/**
 * The small card in the corner, on any page that doesn't list the hints itself. It never takes focus; closing it hides it
 * on this device until more has been played. The live region stays on the page so the card is read out when it appears.
 */
export function PlayHintCard({ path, gameOpen }: { path: string; gameOpen: boolean }) {
  const all = usePlayHints();
  const closed = useClosedHints();
  const onPage = useHintsOnPage();
  const hints = all.filter((h) => !isClosed(closed, h));
  return (
    <div role="status">{!gameOpen && !onPage && hints.length ? <Card hints={hints} all={all} more={path === "/" ? "/playing" : "/"} /> : null}</div>
  );
}

import { Square } from "lucide-react";
import { clock, useElapsedSec, useTimer, useTimerActions } from "../../lib/time.ts";
import { Icon } from "../ui.tsx";
import { TimeIcon } from "../icons/OwnIcon.tsx";
import "../../styles/time-sources.css";

/** Start or stop the session timer for one game. One timer runs at a time; the others are disabled while it does. */
export function TimerButton({ gameId, title, className = "btn" }: { gameId: number; title: string; className?: string }) {
  const timer = useTimer();
  const { start, stop } = useTimerActions();
  const mine = timer?.gameId === gameId;
  const sec = useElapsedSec(mine ? timer.startedAt : null);
  if (mine) {
    return (
      <button type="button" className={`${className} timer-on`} onClick={() => void stop()} aria-label={`Stop the timer for ${title}, running ${clock(sec)}`}>
        <Icon icon={Square} /> Stop timer <span className="timer-clock">{clock(sec)}</span>
      </button>
    );
  }
  return (
    <button type="button" className={className} disabled={!!timer} title={timer ? `The timer is running for ${timer.title}. Stop it first.` : "Time this session and log it when you stop"} onClick={() => void start(gameId, title)}>
      <Icon icon={TimeIcon} small /> Start timer
    </button>
  );
}

/** In the sidebar and the phone top bar while a timer runs: shows the game and the time; selecting it stops the timer. */
export function TimerChip({ variant }: { variant: "side" | "top" }) {
  const timer = useTimer();
  const { stop } = useTimerActions();
  const sec = useElapsedSec(timer?.startedAt ?? null);
  if (!timer) return null;
  const label = `Stop the timer for ${timer.title}, running ${clock(sec)}`;
  if (variant === "top") {
    return (
      <button type="button" className="ibtn timer-chip-top" aria-label={label} title={label} onClick={() => void stop()}>
        <Icon icon={Square} />
        <span className="timer-clock">{clock(sec)}</span>
      </button>
    );
  }
  return (
    <button type="button" className="nv timer-chip" aria-label={label} title={label} onClick={() => void stop()}>
      <Icon icon={Square} />
      <span className="lb">Stop {timer.title}</span>
      <span className="cnt timer-clock">{clock(sec)}</span>
    </button>
  );
}

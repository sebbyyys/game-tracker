import { formatDuration } from "@gt/core";
import "../../styles/actions.css";

/**
 * Steam time a run shows that was played before it (`earlierMin`), with the way to take it off. An offer, not a fault:
 * someone who was halfway through when they set the tracker up keeps it.
 */
export function EarlierTime({ minutes, disabled, onLeaveOut, className = "" }: { minutes: number; disabled?: boolean; onLeaveOut: () => void; className?: string }) {
  return (
    <p className={`earlier ${className}`.trim()}>
      <span>Includes {formatDuration(minutes)} Steam counted before this run.</span>
      <button type="button" className="btn sm" disabled={disabled} onClick={onLeaveOut}>
        Leave it out
      </button>
    </p>
  );
}

export const leftOutText = (minutes: number, title: string) => `Left the ${formatDuration(minutes)} from before the run out of ${title}.`;

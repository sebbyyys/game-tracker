import { Info } from "lucide-react";
import { actions, useRunAction } from "../../lib/actions.ts";
import { showsOngoingHint } from "../../lib/ongoing.ts";
import type { Game } from "../../lib/types.ts";
import { Icon } from "../ui.tsx";
import "../../styles/ongoing.css";

/** The "Ongoing game" switch with its one-line help. Saves at once; the toast offers Undo. */
export function OngoingSwitch({ game }: { game: Game }) {
  const { run } = useRunAction();
  return (
    <div className="field span2 dw-ongoing">
      <label className="check">
        <input
          type="checkbox"
          role="switch"
          checked={game.ongoing}
          onChange={(e) => void run(() => actions.updateGame(game.id, { ongoing: e.target.checked }), e.target.checked ? `${game.title} is marked as ongoing.` : `${game.title} is no longer ongoing.`)}
        />
        Ongoing game
      </label>
      <span className="hint">Games you play without an end, like Overwatch. Left out of backlog totals and Pick for tonight.</span>
    </div>
  );
}

/** When Steam suggests the game might be ongoing and you haven't answered yet: a small callout with the two answers. */
export function OngoingHint({ game }: { game: Game }) {
  const { run } = useRunAction();
  if (!showsOngoingHint(game)) return null;
  return (
    <div className="dw-hint" role="group" aria-label="Ongoing suggestion">
      <p>
        <Icon icon={Info} /> Steam lists this as {game.ongoingHint}. Mark as ongoing?
      </p>
      <div className="dw-hint-acts">
        <button type="button" className="btn primary" onClick={() => void run(() => actions.updateGame(game.id, { ongoing: true }), `${game.title} is marked as ongoing.`)}>
          Mark ongoing
        </button>
        <button type="button" className="btn" onClick={() => void run(() => actions.updateGame(game.id, { ongoingReviewed: true }), `${game.title} is not ongoing.`)}>
          Not ongoing
        </button>
      </div>
    </div>
  );
}

import { Link } from "@tanstack/react-router";
import { nothingToPick } from "../../lib/firstDay.ts";
import { useCounts } from "../../lib/queries.ts";
import { openAddGame } from "../editor/store.ts";

/** True when the backlog has nothing to start, so the next step under "Nothing on the go" is adding a game. */
export function useNothingToPick(): boolean {
  const counts = useCounts().data;
  return !!counts && nothingToPick(counts);
}

/** The next step in words: pick from the backlog, or add a game when there is nothing to pick. */
export function NextGameLink() {
  return useNothingToPick() ? (
    <button type="button" className="linkbtn" onClick={() => openAddGame({ status: "playing" })}>Add a game.</button>
  ) : (
    <Link to="/backlog">Pick something from the backlog.</Link>
  );
}

/** The button under an empty finished list: with nothing on the go there is nothing to finish, so offer to add one. */
export function FinishedNext() {
  return useCounts().data?.playing === 0 ? (
    <button type="button" className="btn primary" onClick={() => openAddGame({ status: "completed" })}>Add a finished game</button>
  ) : (
    <Link to="/playing" className="btn primary">Go to now playing</Link>
  );
}

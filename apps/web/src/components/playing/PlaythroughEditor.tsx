import { BookOpen, Check, Pencil } from "lucide-react";
import { useState } from "react";
import { actions, useRunAction } from "../../lib/actions.ts";
import { storyAction } from "../../lib/story.ts";
import { MarkCompleteDialog } from "../actions/MarkCompleteDialog.tsx";
import { StoryDialog } from "../actions/StoryDialog.tsx";
import { PlayFields } from "../editor/PlaySection.tsx";
import { useEditGame } from "../editor/store.ts";
import { Icon } from "../ui.tsx";
import type { PlayingItem } from "./parts.tsx";
import { DropIcon, PauseIcon } from "../icons/OwnIcon.tsx";

/**
 * The quick panel under a game on Now playing (all three layouts). The fields are the editor's Play section shown inline;
 * "Edit all details" opens the full game editor at that section.
 */
export function PlaythroughEditor({ item, today, onBackToBacklog }: { item: PlayingItem; today: string; onBackToBacklog?: () => void }) {
  const { row, playthrough: pt, game } = item;
  const { run } = useRunAction();
  const editGame = useEditGame();
  const [completing, setCompleting] = useState(false);
  const [story, setStory] = useState(false);
  return (
    <div className="ed" role="group" aria-label={`Edit ${row.title}`}>
      <PlayFields item={item} today={today} />
      <div className="ed-actions">
        <button type="button" className="btn primary" onClick={() => setCompleting(true)}>
          <Icon icon={Check} /> Mark complete
        </button>
        <button type="button" className="btn" onClick={() => setStory(true)}>
          <Icon icon={BookOpen} /> {storyAction(pt)}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            onBackToBacklog?.();
            void run(() => actions.toBacklog(row.gameId), `${row.title} moved back to the backlog.`);
          }}
        >
          Back to backlog
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            onBackToBacklog?.();
            void run(() => actions.endRun(row.gameId, "shelved"), `${row.title} shelved. Start it again to continue the run.`);
          }}
        >
          <Icon icon={PauseIcon} small /> Shelve
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            onBackToBacklog?.();
            void run(() => actions.endRun(row.gameId, "dropped"), `${row.title} dropped. Start it again to continue the run.`);
          }}
        >
          <Icon icon={DropIcon} small /> Drop
        </button>
        <button type="button" className="btn ghost" onClick={() => editGame(row.gameId, "play")}>
          <Icon icon={Pencil} /> Edit all details
        </button>
      </div>
      {completing ? <MarkCompleteDialog game={game} playthrough={pt} playedMin={row.playedMin} today={today} onClose={() => setCompleting(false)} /> : null}
      {story ? <StoryDialog game={game} playthrough={pt} today={today} onClose={() => setStory(false)} /> : null}
    </div>
  );
}

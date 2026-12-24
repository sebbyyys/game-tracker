import { X } from "lucide-react";
import { pluralize } from "@gt/core";
import { MenuButton } from "../backlog/cells.tsx";
import { PlatformMenu } from "../backlog/BulkBar.tsx";
import { DeleteSelected } from "../backlog/DeleteSelected.tsx";
import { AddToListButton } from "../lists/AddToList.tsx";
import { MenuOpt } from "../Menu.tsx";
import { Icon } from "../ui.tsx";
import { actions, useRunAction } from "../../lib/actions.ts";
import { useSelectedGames } from "../../lib/selectedGames.ts";
import type { Completion, ViewGame } from "../../lib/types.ts";

/**
 * The selection bar on Completed: set the score or platform of several games at once, or delete them. The Backlog's bar,
 * with the edits that make sense here. The score belongs to each game's completion, so games without one are left out of it.
 */
export function CompletedBar({ rows, onClear }: { rows: { game: ViewGame; completion: Completion | null }[]; onClear: () => void }) {
  const { run } = useRunAction();
  const byGame = new Map(rows.map((r) => [r.game.id, r]));
  const picked = [...byGame.values()];
  const gameIds = picked.map((r) => r.game.id);
  useSelectedGames(gameIds);
  const completionIds = picked.flatMap((r) => (r.completion ? [r.completion.id] : []));
  const n = pluralize(gameIds.length, "game");
  const score = (v: number | null) =>
    void run(() => actions.bulkScore(completionIds, v), v === null ? `Score cleared for ${pluralize(completionIds.length, "game")}.` : `Scored ${pluralize(completionIds.length, "game")} ${v}/10.`);
  return (
    <div className="bbar" role="region" aria-label="Edit selected games">
      <div className="bbar-head">
        <span className="count" aria-live="polite">
          <i aria-hidden="true" />
          {gameIds.length} selected
        </span>
        <button type="button" className="btn ghost bbar-clear" onClick={onClear}>
          <Icon icon={X} />
          Clear
        </button>
      </div>
      <div className="bbar-acts">
        {completionIds.length ? (
          <MenuButton label="Set score" menuLabel="Set score">
            {(close) => (
              <>
                <div className="mh">Score for {pluralize(completionIds.length, "game")}</div>
                {Array.from({ length: 10 }, (_, i) => 10 - i).map((v) => (
                  <MenuOpt key={v} onSelect={() => { close(); score(v); }}>
                    {v}/10
                  </MenuOpt>
                ))}
                <MenuOpt onSelect={() => { close(); score(null); }}>No score</MenuOpt>
              </>
            )}
          </MenuButton>
        ) : null}
        <PlatformMenu n={n} onPick={(p) => void run(() => actions.bulkUpdate(gameIds, { platform: p }), `Platform set to ${p} for ${n}.`)} />
        <AddToListButton games={picked.map((r) => r.game)} />
        <DeleteSelected games={picked.map((r) => ({ id: r.game.id, title: r.game.title }))} onDone={onClear} />
      </div>
    </div>
  );
}

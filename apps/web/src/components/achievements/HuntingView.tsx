import { Star } from "lucide-react";
import type { ReactNode } from "react";
import { GameArt, type ArtGame } from "../GameArt.tsx";
import { EmptyState, Panel } from "../ui.tsx";
import type { Achievement } from "../../lib/types.ts";
import { openAchievementsView, useTargetActions } from "./targetActions.ts";
import { TargetRow } from "./TargetRow.tsx";
import type { HuntGroup } from "./targets.ts";
import "../../styles/ach-targets.css";

/** Every target across games, grouped by game: locked ones first, a star to stop going for one, a link into the game's Achievements tab. */
export function HuntingView({ groups, game, today, onOpenGame, noMatches }: { groups: HuntGroup[]; game: (id: number) => ArtGame; today: string; onOpenGame: (id: number) => void; /** Shown when there are targets, all filtered out. */ noMatches?: ReactNode }) {
  const tg = useTargetActions();
  if (groups.length === 0 && noMatches) return <Panel>{noMatches}</Panel>;
  if (groups.length === 0) {
    return (
      <Panel>
        <EmptyState icon={Star} row title="No targets to show">
          Open a game's Achievements tab and press the star on the ones you're going for. They show up here, grouped by game.
        </EmptyState>
      </Panel>
    );
  }
  return (
    <div className="tg-hunt">
      {groups.map((g) => {
        const pct = g.total ? Math.round((g.done / g.total) * 100) : 0;
        return (
          <Panel key={g.gameId} className="tg-hgroup">
            <div className="tg-hhead">
              <GameArt game={game(g.gameId)} variant="thumb" w={64} className="tg-hart" />
              <div className="tg-htitle">
                <button type="button" className="rowlink" onClick={() => openAchievementsView(g.gameId)} aria-label={`${g.title}: open achievements`}>{g.title}</button>
                <span className="dw-note"><b className="num">{g.done}</b> / <b className="num">{g.total}</b> {g.total === 1 ? "target" : "targets"} done</span>
              </div>
              <div className={`ach-bar tg-hbar${g.done === g.total ? " done" : ""}`} role="img" aria-label={`${pct}% of targets done`}><i style={{ width: `${pct}%` }} /></div>
            </div>
            <ul className="dw-ach tg-list">
              {g.items.map((a: Achievement) => (
                <TargetRow
                  key={a.id}
                  a={a}
                  today={today}
                  busy={tg.busy}
                  onTarget={(x) => void tg.setTarget(x, !x.target)}
                  onUnlock={a.steamApiName == null ? (x) => void tg.setUnlocked(x, x.status === "Locked", today) : undefined}
                />
              ))}
            </ul>
          </Panel>
        );
      })}
    </div>
  );
}

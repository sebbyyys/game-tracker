import { Star } from "lucide-react";
import { useMemo } from "react";
import { Button, Icon } from "../ui.tsx";
import { useAchievements } from "../../lib/queries.ts";
import { today } from "./AchievementDialog.tsx";
import { AchIcon } from "./AchIcon.tsx";
import { sortTargets, targetCounts } from "./targets.ts";
import { useTargetActions } from "./targetActions.ts";
import "../../styles/ach-targets.css";

/**
 * "Going for: 3 of 8 done" and the next few locked targets of one game, with the star to stop going for one.
 * Steam decides what is unlocked for Steam games, so "Unlocked it" only shows for achievements added by hand.
 * Not placed anywhere yet; Now Playing will use it.
 */
export function TargetsPreview({ gameId, limit = 3, onOpenAll }: { gameId: number; limit?: number; onOpenAll?: () => void }) {
  const q = useAchievements(gameId);
  const tg = useTargetActions();
  const list = q.data;
  const counts = useMemo(() => targetCounts(list ?? []), [list]);
  const next = useMemo(() => sortTargets(list ?? []).filter((a) => a.status !== "Unlocked").slice(0, Math.max(0, limit)), [list, limit]);
  if (!list) return q.isError ? <p className="dw-note tgp-msg">Couldn't load the targets.</p> : <div className="tgp" aria-busy="true" />;

  if (counts.going === 0) {
    return (
      <div className="tgp tgp-empty" data-testid="targets-preview">
        <p className="tgp-head"><b>Going for:</b> no targets yet</p>
        {onOpenAll ? <Button size="sm" icon={Star} onClick={onOpenAll}>Pick achievements to go for</Button> : null}
      </div>
    );
  }
  const left = counts.going - counts.targetsDone;
  const more = left - next.length;
  return (
    <div className="tgp" data-testid="targets-preview">
      <div className="tgp-top">
        <p className="tgp-head">
          <b>Going for:</b> <span className="num">{counts.targetsDone}</span> of <span className="num">{counts.going}</span> done
        </p>
        {onOpenAll ? <button type="button" className="rowlink tgp-all" onClick={onOpenAll}>See all</button> : null}
      </div>
      {next.length ? (
        <ul className="tgp-list">
          {next.map((a) => (
            <li key={a.id} className="tgp-row">
              {a.hasIcon ? <AchIcon a={a} size={28} /> : null}
              <span className="tgp-n">
                <span className="tgp-t">{a.name}</span>
                {a.rarityPct != null ? <span className="tgp-r">{a.rarityPct}% of players</span> : null}
              </span>
              {a.steamApiName == null ? (
                <button type="button" className="btn sm" disabled={tg.busy} onClick={() => void tg.setUnlocked(a, true, today())} aria-label={`Unlocked it: ${a.name}`}>
                  Unlocked it
                </button>
              ) : null}
              <button type="button" className="tg-star" disabled={tg.busy} aria-pressed={a.target} aria-label={`Go for ${a.name}`} title="Going for this. Click to stop." onClick={() => void tg.setTarget(a, false)}>
                <Icon icon={Star} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="dw-note">All {counts.going} {counts.going === 1 ? "target" : "targets"} done.</p>
      )}
      {more > 0 ? <p className="dw-note tgp-more">and {more} more</p> : null}
    </div>
  );
}

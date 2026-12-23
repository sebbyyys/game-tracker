import { isRare } from "@gt/core";
import { GameArt, type ArtGame } from "../GameArt.tsx";
import { Button, Icon } from "../ui.tsx";
import { pickArt, type ArtKind } from "../../lib/art.ts";
import { useArtImages } from "../artImages.tsx";
import type { Achievement } from "../../lib/types.ts";
import { today } from "./AchievementDialog.tsx";
import { AchIcon } from "./AchIcon.tsx";
import { longDate, relativeDay } from "./achViews.ts";
import { AchievementsIcon, RareIcon } from "../icons/OwnIcon.tsx";

/** The three latest unlocks across all games (by unlock date, then newest row first). */
export const latestUnlocks = (items: readonly Achievement[], n = 3) =>
  items
    .filter((a) => a.status === "Unlocked" && a.unlockedOn)
    .sort((a, b) => (b.unlockedOn! < a.unlockedOn! ? -1 : b.unlockedOn! > a.unlockedOn! ? 1 : b.id - a.id))
    .slice(0, n);

/** The game's art, cropped square around your focus point. */
function SquareArt({ game, kind }: { game: ArtGame; kind: ArtKind }) {
  const art = useArtImages(game, pickArt(game, "wide", { kind }), { className: "ach-ico", width: 72, height: 72 });
  return <span className="ach-rc-media art">{art.images}</span>;
}

/** The big picture on a card: the achievement's icon, else the game's art, else a trophy. Always the same box, so nothing shifts. */
function Media({ a, game }: { a: Achievement; game: ArtGame }) {
  if (a.hasIcon) return <span className="ach-rc-media"><AchIcon a={a} size={72} /></span>;
  if (game.artKinds?.length) return <SquareArt game={game} kind={game.artKinds.includes("header") ? "header" : game.artKinds[0]!} />;
  return <span className="ach-rc-media"><span className="ach-ph" aria-hidden="true"><Icon icon={AchievementsIcon} size={30} /></span></span>;
}

/** Recently unlocked: up to three cards. Three across on a desktop, a swipeable row on a phone. */
export function RecentlyUnlocked({ items, game, title, onOpenGame, onSeeAll }: { items: Achievement[]; game: (id: number) => ArtGame; title: (id: number) => string; onOpenGame: (id: number) => void; onSeeAll?: () => void }) {
  const recent = latestUnlocks(items);
  if (recent.length === 0) return null;
  const now = today();
  return (
    <section className="ach-rcs" aria-labelledby="ach-rcs-h">
      <div className="ach-rcs-head">
        <h2 id="ach-rcs-h">Recently unlocked</h2>
        {onSeeAll ? <Button variant="ghost" size="sm" onClick={onSeeAll}>See all</Button> : null}
      </div>
      <ul className="ach-rcs-list">
        {recent.map((a) => {
          const g = game(a.gameId);
          return (
            <li key={a.id} className={`ach-rc${isRare(a) ? " rare" : ""}`}>
              <Media a={a} game={g} />
              <div className="ach-rc-body">
                <span className="ach-rc-name" title={a.description ?? undefined}>{a.name}</span>
                <span className="ach-rc-game">
                  <GameArt game={g} w={40} />
                  <button type="button" className="rowlink" onClick={() => onOpenGame(a.gameId)}>{title(a.gameId)}</button>
                </span>
                <span className="ach-rc-meta">
                  <time dateTime={a.unlockedOn!} title={longDate(a.unlockedOn!)}>{relativeDay(a.unlockedOn!, now)}</time>
                  {isRare(a) ? (
                    <span className="ach-rc-rare" title={`${a.rarityPct}% of players have this`}>
                      <Icon icon={RareIcon} small />
                      Rare
                    </span>
                  ) : null}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

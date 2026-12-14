import { GameArt, type ArtGame } from "../GameArt.tsx";
import "../../styles/actions.css";

/** What the action dialogs need of a game: a view row (`ViewGame`), a full `Game` or an index item all fit. */
export type DialogGame = ArtGame & { platform?: string | null };

/** The dialog's second line: the game's art thumb and its title. */
export function GameSub({ game }: { game: ArtGame }) {
  return (
    <span className="gs">
      <GameArt game={game} w={46} />
      <span className="gs-t">{game.title}</span>
    </span>
  );
}

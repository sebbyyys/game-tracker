import { GameArt, type ArtGame } from "../../GameArt.tsx";
import { tintVar, useTint } from "./useTint.ts";
import "./parts.css";

/** A small cartridge: the plastic in the game's colour, with its cover as the label. Decorative; the title is beside it. */
export function Cart({ game }: { game: ArtGame }) {
  const tint = useTint(game);
  return (
    <span className="hh-cart hh-mini" style={tintVar(tint)} aria-hidden="true">
      <span className="hh-grip" />
      <span className="hh-label"><GameArt game={game} /></span>
    </span>
  );
}

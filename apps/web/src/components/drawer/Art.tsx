import { GameArt, type ArtGame } from "../GameArt.tsx";

/**
 * Compatibility only: the old capsule, now a GameArt thumb. New code should use <GameArt> directly.
 * Still exported because the Wrapped page imports it; once it uses GameArt this file can go.
 */
export function ArtCapsule({ game }: { game: ArtGame; lookingUp?: boolean }) {
  return <GameArt game={game} className="dwa-cap" alt={`${game.title} cover art`} />;
}

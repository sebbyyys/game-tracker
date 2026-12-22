import { useGameSwitch, useSwitchKeys } from "../../dashboard/useGameSwitch.ts";
import { GameArt } from "../../GameArt.tsx";

/** "Tonight": the games on the go as covers. Click one, or press its number, to light the room with it. */
export function Tonight({ today }: { today: string }) {
  const { loading, hero, choices, choose } = useGameSwitch(today);
  const said = useSwitchKeys(choices, choose);
  if (loading || choices.length < 2) return null;
  return (
    <div className="ll-tonight" role="group" aria-label="Choose the game on the dashboard">
      <span className="ll-tonight-l" aria-hidden="true">Tonight</span>
      {choices.map((c, n) => (
        <button key={c.row.gameId} type="button" data-game-id={c.row.gameId} title={c.row.title} aria-pressed={c.row.gameId === hero?.row.gameId} aria-keyshortcuts={String(n + 1)} onClick={() => choose(c.row.gameId)}>
          <GameArt game={c.game} variant="card" />
          <kbd aria-hidden="true">{n + 1}</kbd>
          <span className="vh">{c.row.title}</span>
        </button>
      ))}
      <span className="vh" role="status">{said}</span>
    </div>
  );
}

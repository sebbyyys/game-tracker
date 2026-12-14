import { useState } from "react";
import { Stars } from "../ui.tsx";
import { Menu, MenuOpt } from "../Menu.tsx";
import { actions, useRunAction } from "../../lib/actions.ts";

/** Score + stars; the whole cell is a button that opens a 1–10 menu (or clear). Unscored rows show five empty stars. */
export function ScoreCell({ completionId, title, score, stars }: { completionId: number; title: string; score: number | null; stars: number | null }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const { run } = useRunAction();
  const set = async (value: number | null) => {
    setAnchor(null);
    if (value === score) return;
    await run(
      () => actions.updateCompletion(completionId, { score: value }),
      value === null ? `Cleared the score for ${title}.` : `Scored ${title} ${value} out of 10.`,
    );
  };
  return (
    <>
      <button className={`score-btn${score == null ? " unset" : ""}`} aria-haspopup="menu" aria-label={`Score for ${title}: ${score ?? "none"}. Change`} onClick={(e) => setAnchor(e.currentTarget)}>
        {score == null ? (
          // Five quiet empty stars that light up on hover: no repeated "Add score" text.
          <Stars value={0} label="Not scored" />
        ) : (
          <>
            <b>{score}</b>
            <Stars value={stars} />
          </>
        )}
      </button>
      <Menu anchor={anchor} open={anchor !== null} onClose={() => setAnchor(null)} label={`Score for ${title}`}>
        <div className="mh">Score out of 10</div>
        {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((n) => (
          <MenuOpt key={n} checked={score === n} onSelect={() => void set(n)}>
            <span className="num">{n}</span>
          </MenuOpt>
        ))}
        {score != null ? <MenuOpt onSelect={() => void set(null)}>Clear score</MenuOpt> : null}
      </Menu>
    </>
  );
}

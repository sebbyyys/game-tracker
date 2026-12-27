/**
 * The Lamplight backlog's side sleeve: the game of the row under the pointer or the keyboard, with its cover, how many
 * evenings it takes and Start playing. Wide screens only; the table beside it is unchanged.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { formatDuration, nextReason } from "@gt/core";
import { useSessions } from "../../../lib/queries.ts";
import type { BacklogView, ViewGame } from "../../../lib/types.ts";
import { CompatBadge } from "../../CompatBadge.tsx";
import { GameArt } from "../../GameArt.tsx";
import { Icon } from "../../ui.tsx";
import { eveningFrom, usualEvening } from "./lampData.ts";
import { useSleeveTint } from "./tint.ts";
import { StartIcon } from "../../icons/OwnIcon.tsx";
import "./sleeve.css";

type Row = BacklogView["rows"][number];

/** The game id of the table row the pointer rests on, or the keyboard is on. */
function useShownRow() {
  const ref = useRef<HTMLElement>(null);
  const [id, setId] = useState<number | null>(null);
  useEffect(() => {
    const page = ref.current?.parentElement;
    if (!page) return;
    let wait: ReturnType<typeof setTimeout> | undefined;
    const rowOf = (t: EventTarget | null) => (t as HTMLElement | null)?.closest<HTMLElement>(".tpanel [data-game-id]");
    // Only after a moment's rest, so passing over rows on the way to the sleeve doesn't change it.
    const over = (e: Event) => {
      clearTimeout(wait);
      const row = rowOf(e.target);
      if (row) wait = setTimeout(() => setId(Number(row.dataset.gameId)), 140);
    };
    const leave = () => clearTimeout(wait);
    const focus = (e: Event) => {
      const row = rowOf(e.target);
      if (row) setId(Number(row.dataset.gameId));
    };
    const key = () => requestAnimationFrame(() => {
      const row = page.querySelector<HTMLElement>("tr.is-kb[data-game-id]");
      if (row) setId(Number(row.dataset.gameId));
    });
    page.addEventListener("pointerover", over);
    page.addEventListener("pointerleave", leave);
    page.addEventListener("focusin", focus);
    page.addEventListener("keydown", key);
    return () => {
      clearTimeout(wait);
      page.removeEventListener("pointerover", over);
      page.removeEventListener("pointerleave", leave);
      page.removeEventListener("focusin", focus);
      page.removeEventListener("keydown", key);
    };
  }, []);
  return { ref, id };
}

export default function Sleeve({ rows, today, onStart, onOpen }: { rows: Row[]; today: string; onStart: (g: ViewGame) => void; onOpen: (id: number) => void }) {
  const { ref, id } = useShownRow();
  const hit = rows.find((r) => r.game.id === id) ?? rows[0];
  const game = hit?.game;
  const recent = useSessions({ from: eveningFrom(today), to: today });
  const evening = useMemo(() => usualEvening(recent.data ?? []), [recent.data]);
  const tint = useSleeveTint(game);
  const main = game?.hltbMainMin || null;
  const nights = main && evening ? Math.max(1, Math.round(main / evening)) : null;
  // The priority has its own line below.
  const why = hit ? nextReason({ reasons: hit.row.whatNextReasons }, { priority: false }) : "";
  const about = game ? [game.type === "DLC" ? "DLC" : null, game.releaseYear ? `from ${game.releaseYear}` : null, game.platform ? `on ${game.platform}` : null].filter(Boolean).join(" ") : "";
  return (
    <aside ref={ref} className="ll-sleeve" aria-label="Preview" style={tint} hidden={!game}>
      {hit && game ? (
        <>
          <GameArt game={game} variant="card" />
          <div className="ll-sleeve-body">
            <h2>{game.title}</h2>
            {about || hit.row.wishlist ? <p>{about ? `${about[0]!.toUpperCase()}${about.slice(1)}.` : ""}{hit.row.wishlist ? " On your wishlist, not owned yet." : ""}</p> : null}
            {game.ongoing ? (
              <p className="ll-sleeve-len"><b>Ongoing</b> no end to count down to</p>
            ) : nights ? (
              <p className="ll-sleeve-len"><b>{nights}</b> {nights === 1 ? "evening" : "evenings"} of main story ({formatDuration(main!)})</p>
            ) : main ? (
              <p className="ll-sleeve-len"><b>{formatDuration(main)}</b> main story</p>
            ) : (
              <p>No length for this one yet.</p>
            )}
            <dl>
              {game.hltb100Min ? (<><dt>100%</dt><dd>{formatDuration(game.hltb100Min)}</dd></>) : null}
              <dt>Priority</dt>
              <dd>{game.priority ?? "Not set"}</dd>
              {game.protondbTier || game.deckStatus ? (<><dt>Linux</dt><dd><CompatBadge game={game} /></dd></>) : null}
              {game.tags.length ? (<><dt>Tags</dt><dd>{game.tags.join(", ")}</dd></>) : null}
            </dl>
            {why ? <p className="ll-sleeve-why">{why}.</p> : null}
            <div className="ll-sleeve-acts">
              <button type="button" className="btn primary" onClick={() => onStart(game)}><Icon icon={StartIcon} small /> Start playing</button>
              <button type="button" className="btn" onClick={() => onOpen(game.id)}>Open</button>
            </div>
          </div>
        </>
      ) : null}
    </aside>
  );
}

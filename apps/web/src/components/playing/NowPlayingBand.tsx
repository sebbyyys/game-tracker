import "../../styles/playing.css";
import { Link } from "@tanstack/react-router";
import { useEffect, useMemo } from "react";
import { playingSummary } from "@gt/core";
import { usePlaying } from "../../lib/queries.ts";
import { usePinned } from "../../lib/pin.ts";
import { EmptyState, ErrorState } from "../ui.tsx";
import { useFirstVisit } from "./motion.tsx";
import { pickHero, readHint, sortPlaying, usePlaySort, writeHint } from "./order.ts";
import type { PlayingItem } from "./parts.tsx";
import { useShowProgress } from "./parts.tsx";
import { BandRow, BandRowSkeleton } from "./BandRow.tsx";
import { NextGameLink } from "./NothingOn.tsx";

/**
 * The dashboard's games on the go, as tiles. With the hero on the page (`others`) it is "Also playing" and leaves out the
 * hero's game, so no game is shown twice; with nothing left to show it takes no room. On its own it lists them all.
 * It loads on its own (same request as the Now playing page).
 */
export function NowPlayingBand({ others, editing }: { others?: boolean; editing?: boolean }) {
  const q = usePlaying();
  const first = useFirstVisit("band");
  const rows = q.data?.rows;
  useEffect(() => {
    if (rows) writeHint({ playing: rows.length });
  }, [rows?.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const showProgress = useShowProgress();
  const pinned = usePinned();
  const [sort] = usePlaySort(showProgress);
  const sorted = useMemo(() => (rows ? sortPlaying(rows as PlayingItem[], sort, showProgress) : []), [rows, sort, showProgress]);
  const heroId = others && rows ? pickHero(rows as PlayingItem[], pinned, q.data!.today, showProgress)?.row.gameId : undefined;
  const list = sorted.filter((i) => i.row.gameId !== heroId);
  const hint = useMemo(readHint, []).playing;
  if (others && !editing && !q.isError && (rows ? list.length === 0 : hint <= 1)) return null;
  const title = others ? "Also playing" : "Now playing";
  return (
    <section className="pband" aria-labelledby="h-np" aria-busy={q.isPending || undefined}>
      <div className="pband-head">
        <span className="mark" aria-hidden="true" />
        <h2 id="h-np">{title}</h2>
        {rows && rows.length > 0 ? <span className="sum">{playingSummary(rows.map((r) => r.row), showProgress && rows.some((i) => !i.game.ongoing && !i.row.onHold))}</span> : null}
        <Link to="/playing">Open now playing</Link>
      </div>
      {q.isError ? (
        <ErrorState error={q.error} retry={() => void q.refetch()} />
      ) : !rows ? (
        hint === 0 ? (
          <div className="pband-empty" />
        ) : (
          <div className="pr-list">
            {Array.from({ length: Math.min(others ? hint - 1 : hint, 8) }, (_, i) => (
              <BandRowSkeleton key={i} />
            ))}
          </div>
        )
      ) : list.length === 0 ? (
        <div className="pband-empty">
          <EmptyState row title={rows.length ? "No other games on the go." : "Nothing on the go."}>
            <NextGameLink />
          </EmptyState>
        </div>
      ) : (
        <div className={`pr-list${first ? " stagger" : ""}`}>
          {list.map((item) => (
            <BandRow key={item.playthrough.id} item={item} today={q.data!.today} enter={first} />
          ))}
        </div>
      )}
    </section>
  );
}

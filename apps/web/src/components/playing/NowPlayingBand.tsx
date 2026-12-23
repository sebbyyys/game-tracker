import "../../styles/playing.css";
import { Link } from "@tanstack/react-router";
import { useEffect, useMemo } from "react";
import { playingSummary } from "@gt/core";
import { usePlaying } from "../../lib/queries.ts";
import { EmptyState, ErrorState } from "../ui.tsx";
import { useFirstVisit } from "./motion.tsx";
import { readHint, sortPlaying, usePlaySort, writeHint } from "./order.ts";
import type { PlayingItem } from "./parts.tsx";
import { useShowProgress } from "./parts.tsx";
import { BandRow, BandRowSkeleton } from "./BandRow.tsx";
import { NextGameLink } from "./NothingOn.tsx";

/**
 * The dashboard's hero: the games on the go, each with art, progress and "+ time".
 * It loads on its own (same request as the Now playing page) and reserves its final height while it does,
 * sized from the last list it saw, so nothing below it moves when the data lands.
 */
export function NowPlayingBand() {
  const q = usePlaying();
  const first = useFirstVisit("band");
  const rows = q.data?.rows;
  useEffect(() => {
    if (rows) writeHint({ playing: rows.length });
  }, [rows?.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const showProgress = useShowProgress();
  const [sort] = usePlaySort(showProgress);
  const sorted = useMemo(() => (rows ? sortPlaying(rows as PlayingItem[], sort, showProgress) : []), [rows, sort, showProgress]);
  const hint = useMemo(readHint, []).playing;
  return (
    <section className="pband" aria-labelledby="h-np" aria-busy={q.isPending || undefined}>
      <div className="pband-head">
        <span className="mark" aria-hidden="true" />
        <h2 id="h-np">Now playing</h2>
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
            {Array.from({ length: Math.min(hint, 8) }, (_, i) => (
              <BandRowSkeleton key={i} />
            ))}
          </div>
        )
      ) : rows.length === 0 ? (
        <div className="pband-empty">
          <EmptyState row title="Nothing on the go.">
            <NextGameLink />
          </EmptyState>
        </div>
      ) : (
        <div className={`pr-list${first ? " stagger" : ""}`}>
          {sorted.map((item) => (
            <BandRow key={item.playthrough.id} item={item} today={q.data!.today} enter={first} />
          ))}
        </div>
      )}
    </section>
  );
}

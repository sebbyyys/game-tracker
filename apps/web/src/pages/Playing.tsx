import { Link } from "@tanstack/react-router";
import { useEffect, useMemo } from "react";
import { formatDuration } from "@gt/core";
import { useFirstVisit } from "../components/playing/motion.tsx";
import { readHint, SORTS, sortPlaying, usePlaySort, writeHint, type PlaySort } from "../components/playing/order.ts";
import { PlayRow, PlayRowSkeleton, type PlayingItem } from "../components/playing/PlayRow.tsx";
import { PickButton, PickRoute } from "../components/pick/PickRoute.tsx";
import { EmptyState, ErrorState, PageHead } from "../components/ui.tsx";
import { usePlaying } from "../lib/queries.ts";
import "../styles/playing.css";

/** Now playing: one list, one sort order. Each row has everything about the game and its "+ time" buttons. */
export function PlayingPage() {
  const q = usePlaying();
  const [sort, setSort] = usePlaySort();
  const first = useFirstVisit("playing");
  const rows = q.data?.rows;
  const sorted = useMemo(() => (rows ? sortPlaying(rows as PlayingItem[], sort) : []), [rows, sort]);
  const hint = useMemo(readHint, []).playing;
  useEffect(() => {
    if (rows) writeHint({ playing: rows.length });
  }, [rows?.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const left = rows?.reduce((s, r) => s + (r.row.hoursLeftMin ?? 0), 0) ?? 0;
  // While loading, an invisible line of the usual length keeps the header wrapping as it will once loaded.
  const sub = !rows ? <span aria-hidden="true" style={{ visibility: "hidden" }}>{`${Math.max(hint, 1)} games, 00h 00m left between them`}</span> : rows.length === 0 ? "Nothing on the go." : `${rows.length} ${rows.length === 1 ? "game" : "games"}, ${formatDuration(left)} left between them`;

  if (q.isError)
    return (
      <>
        <PageHead title="Now playing" />
        <ErrorState error={q.error} retry={() => void q.refetch()} />
      </>
    );

  return (
    <>
      <PageHead title="Now playing" sub={sub}>
        {(rows ? rows.length > 1 : hint > 1) ? (
          <label className="play-sort">
            <span>Sort</span>
            <select className="sel sm" disabled={!rows} value={sort} onChange={(e) => setSort(e.target.value as PlaySort)}>
              {SORTS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <PickButton primary />
      </PageHead>
      <PickRoute />
      {rows && rows.length === 0 ? (
        <div className="pn">
          <EmptyState
            title="Nothing on the go."
            action={
              <Link to="/backlog" className="btn primary">
                Open the backlog
              </Link>
            }
          >
            Start a game from the backlog and it will show up here.
          </EmptyState>
        </div>
      ) : (
        <section className="pband page" aria-label="Games on the go" aria-busy={!rows || undefined}>
          <div className={`pr-list${first && rows ? " stagger" : ""}`}>
            {rows
              ? sorted.map((item) => <PlayRow key={item.playthrough.id} item={item} today={q.data!.today} variant="page" enter={first} />)
              : Array.from({ length: Math.min(Math.max(hint, 1), 8) }, (_, i) => <PlayRowSkeleton key={i} variant="page" />)}
          </div>
        </section>
      )}
    </>
  );
}

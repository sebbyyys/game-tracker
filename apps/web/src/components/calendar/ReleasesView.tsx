/** Calendar → Releases: tracked games by the month they come out, then the ones with only a year, then what came out lately. */
import { Link } from "@tanstack/react-router";
import { CalendarPlus, ChevronDown } from "lucide-react";
import { useState } from "react";
import { monthTitle, weekdayShort } from "../../lib/calendar.ts";
import { countdown, RECENT_DAYS, useReleases, type UpcomingRelease } from "../../lib/notifications.ts";
import { useGameIndex } from "../../lib/queries.ts";
import { daysAgo, groupReleases, isSoon, releaseWhere } from "../../lib/releases.ts";
import { useOpenGame } from "../../router.tsx";
import { niceDate } from "../drawer/shared.tsx";
import { GameArt } from "../GameArt.tsx";
import { Button, EmptyState, ErrorState, Icon, Panel, Skeleton } from "../ui.tsx";
import { CalendarLinkDialog } from "./CalendarLinkDialog.tsx";

export function ReleasesView() {
  const q = useReleases();
  const index = useGameIndex();
  const open = useOpenGame();
  const [adding, setAdding] = useState(false);

  if (q.isError && !q.data) return <ErrorState error={q.error} retry={() => void q.refetch()} />;
  if (!q.data) {
    return (
      <div className="rel pn">
        <Skeleton rows={4} height={48} />
      </div>
    );
  }

  const { today, items, recent = [] } = q.data;
  const { months, years } = groupReleases(items, today);
  const outThisMonth = recent.some((r) => r.releaseDate?.startsWith(today.slice(0, 7)));

  const list = (games: UpcomingRelease[]) => (
    <ul className="rel-list">
      {games.map((r) => {
        const d = r.releaseDate;
        return (
          <li key={r.gameId} className={`rel-row${d && isSoon(d, today) ? " soon" : ""}`} data-game-id={r.gameId}>
            <GameArt game={index.data?.find((g) => g.id === r.gameId) ?? { id: r.gameId, title: r.title }} w={92} />
            <div className="rel-text">
              <button type="button" className="rel-title" onClick={() => open(r.gameId)}>
                {r.title}
              </button>
              <p>{releaseWhere(r)}</p>
            </div>
            {d ? (
              <div className="rel-when">
                <b>
                  {weekdayShort(d)} {niceDate(d)}
                </b>
                <span>{d < today ? daysAgo(d, today) : countdown(d, today)}</span>
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );

  return (
    <>
      <div className="rel">
        <div className="rel-head">
          <Button icon={CalendarPlus} onClick={() => setAdding(true)}>
            Add to my calendar
          </Button>
        </div>
        {items.length === 0 ? (
          <div className="pn">
            <EmptyState
              title="None of your games are waiting to come out."
              action={
                <Link to="/wishlist" className="btn">
                  Open the Wishlist
                </Link>
              }
            />
          </div>
        ) : (
          <>
            {months.map(({ month, games }) => (
              <Panel key={month} title={monthTitle(`${month}-01`)}>
                {games.length ? list(games) : <p className="rel-none">{outThisMonth ? "Nothing else out this month." : "Nothing out this month."}</p>}
              </Panel>
            ))}
            {years.map(({ year, games }) => (
              <Panel key={year} title={year === Number(today.slice(0, 4)) ? `${year}, exact date unknown` : `${year}, date not announced`}>
                {list(games)}
              </Panel>
            ))}
          </>
        )}
        {recent.length ? (
          <details className="pn rel-recent">
            <summary className="ph">
              <h2>Out recently</h2>
              <span className="aside">
                {recent.length} in the last {RECENT_DAYS} days
              </span>
              <Icon icon={ChevronDown} />
            </summary>
            {list(recent)}
          </details>
        ) : null}
      </div>
      <CalendarLinkDialog open={adding} onClose={() => setAdding(false)} />
    </>
  );
}

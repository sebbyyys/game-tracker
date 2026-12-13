import { Link } from "@tanstack/react-router";
import { AlertTriangle } from "lucide-react";
import { useMemo, useState } from "react";
import { formatDuration, formatPercent } from "@gt/core";
import { MarkCompleteDialog } from "../components/actions/MarkCompleteDialog.tsx";
import { DataTable, type Column } from "../components/DataTable.tsx";
import { ago, shortDate } from "../lib/dates.ts";
import { EditPlaythroughDialog } from "../components/playing/EditPlaythroughDialog.tsx";
import { noEstimateReason, paceText, PlayingCard, type PlayingItem } from "../components/playing/PlayingCard.tsx";
import { PickButton, PickRoute } from "../components/pick/PickRoute.tsx";
import { EmptyState, ErrorState, Icon, PageHead, Skeleton } from "../components/ui.tsx";
import { usePlaying } from "../lib/queries.ts";
import { useGameDrawer } from "../router.tsx";
import "../styles/playing.css";

export function PlayingPage() {
  const q = usePlaying();
  const drawer = useGameDrawer();
  const [completing, setCompleting] = useState<number | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const today = q.data?.today ?? "";
  const rows = q.data?.rows;

  const columns = useMemo<Column<PlayingItem>[]>(
    () => [
      { id: "title", header: "Game", width: 260, frozen: true, sort: (r) => r.row.title, cell: (r) => <span className="ttl"><span className="t">{r.row.title}</span></span> },
      { id: "target", header: "Target", width: 95, hideOnPhone: true, sort: (r) => r.row.target, cell: (r) => r.row.target },
      { id: "progress", header: "Progress", width: 90, align: "right", sort: (r) => r.row.progress, cell: (r) => formatPercent(r.row.progress) },
      { id: "left", header: "Hours left", width: 110, align: "right", sort: (r) => r.row.hoursLeftMin, cell: (r) => formatDuration(r.row.hoursLeftMin) },
      { id: "active", header: "Days active", width: 100, align: "right", hideOnPhone: true, sort: (r) => r.row.daysActive, cell: (r) => r.row.daysActive ?? "—" },
      {
        id: "since",
        header: "Days since played",
        width: 150,
        align: "right",
        sort: (r) => r.row.daysSincePlayed,
        cell: (r) =>
          r.row.stale ? (
            <span className="stale-cell">
              <Icon icon={AlertTriangle} />
              {r.row.daysSincePlayed} (stale)
            </span>
          ) : (
            (r.row.daysSincePlayed ?? "—")
          ),
      },
      { id: "pace", header: "Pace", width: 130, align: "right", hideOnPhone: true, sort: (r) => r.row.paceMinPerWeek, cell: (r) => paceText(r.row) },
      {
        id: "est",
        header: "Estimated finish",
        align: "right",
        width: 190,
        hideOnPhone: true,
        sort: (r) => r.row.estFinish,
        cell: (r) => (r.row.estFinish ? shortDate(r.row.estFinish, today) : <span className="muted">— {noEstimateReason(r.row)}</span>),
      },
    ],
    [today],
  );

  if (q.isError) return <><PageHead title="Now playing" /><ErrorState error={q.error} retry={() => void q.refetch()} /></>;
  if (!rows)
    return (
      <>
        <PageHead title="Now playing" />
        <Skeleton rows={5} height={60} />
      </>
    );

  const left = rows.reduce((s, r) => s + (r.row.hoursLeftMin ?? 0), 0);
  const sub = rows.length === 0 ? "Nothing on the go." : `${rows.length} ${rows.length === 1 ? "game" : "games"}, ${formatDuration(left)} left between them`;
  const completeItem = rows.find((r) => r.game.id === completing);
  const editItem = rows.find((r) => r.game.id === editing);

  return (
    <>
      <PageHead title="Now playing" sub={sub}>
        <PickButton primary />
      </PageHead>
      <PickRoute />
      {rows.length === 0 ? (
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
        <>
          <div className="np-stack">
            {rows.map((item) => (
              <PlayingCard
                key={item.playthrough.id}
                item={item}
                today={today}
                onOpen={() => drawer.open(item.game.id)}
                onComplete={() => setCompleting(item.game.id)}
                onEdit={() => setEditing(item.game.id)}
              />
            ))}
          </div>
          <div className="np-table">
          <DataTable
            rows={rows}
            columns={columns}
            getId={(r) => r.playthrough.id}
            label="Now playing games"
            fill={false}
            minWidth={1000}
            initialSort={{ id: "left", desc: false }}
            onOpen={(r) => drawer.open(r.game.id)}
            status={(ctx) => (
              <>
                <span>
                  <b>{ctx.rows.length}</b> {ctx.rows.length === 1 ? "game" : "games"}
                </span>
                <span>
                  <b>{formatDuration(ctx.rows.reduce((s, r) => s + (r.row.hoursLeftMin ?? 0), 0))}</b> left
                </span>
              </>
            )}
          />
          </div>
        </>
      )}
      {completeItem ? <MarkCompleteDialog game={completeItem.game} playthrough={completeItem.playthrough} today={today} onClose={() => setCompleting(null)} /> : null}
      {editItem ? <EditPlaythroughDialog game={editItem.game} playthrough={editItem.playthrough} today={today} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

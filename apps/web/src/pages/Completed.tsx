import { Link } from "@tanstack/react-router";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useMemo, useState } from "react";
import { formatDuration, formatNumber, formatRatio } from "@gt/core";
import { MonthBars, type MonthBar } from "../components/charts/index.ts";
import { ago, shortDate } from "../lib/dates.ts";
import { ScoreCell } from "../components/completed/ScoreCell.tsx";
import { TagChips } from "../components/tags/TagChips.tsx";
import { TagFilter } from "../components/tags/TagFilter.tsx";
import { hasAnyTag, tagOptions } from "../components/tags/helpers.ts";
import { DataTable, type Column } from "../components/DataTable.tsx";
import { EmptyState, ErrorState, Icon, PageHead, Panel, Skeleton } from "../components/ui.tsx";
import { useCompleted, useSettings } from "../lib/queries.ts";
import type { CompletedView } from "../lib/types.ts";
import { useGameDrawer } from "../router.tsx";
import "../styles/completed.css";

type Item = CompletedView["rows"][number];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function CompletedPage() {
  const q = useCompleted();
  const settings = useSettings();
  const drawer = useGameDrawer();
  const [yearSel, setYearSel] = useState<number | "all" | null>(null);
  const [search, setSearch] = useState("");
  const [tagSel, setTagSel] = useState<string[]>([]);

  const rows = q.data?.rows;
  const today = q.data?.today ?? "";
  const years = useMemo(() => [...new Set((rows ?? []).map((r) => r.row?.year).filter((y): y is number => y != null))].sort((a, b) => b - a), [rows]);
  const statsYear = settings.data?.effectiveStatsYear;
  const year: number | "all" = yearSel ?? (statsYear != null && years.includes(statsYear) ? statsYear : "all");
  const inYear = useMemo(() => (rows ?? []).filter((r) => year === "all" || r.row?.year === year), [rows, year]);
  const needle = search.trim().toLowerCase();
  const shown = useMemo(() => inYear.filter((r) => hasAnyTag(r.game, tagSel) && (!needle || r.game.title.toLowerCase().includes(needle))), [inYear, needle, tagSel]);
  const tagOpts = useMemo(() => tagOptions((rows ?? []).map((r) => r.game)), [rows]);
  // The Tags column only appears once some game has a tag.
  const anyTags = tagOpts.length > 0;

  const chartYear = year === "all" ? (statsYear ?? years[0] ?? Number(today.slice(0, 4))) : year;
  const bars = useMemo<MonthBar[]>(() => {
    const counts = Array<number>(12).fill(0);
    for (const r of shown) if (r.row?.year === chartYear) counts[Number(r.row.completedOn.slice(5, 7)) - 1]!++;
    const curMonth = today.startsWith(String(chartYear)) ? Number(today.slice(5, 7)) - 1 : -1;
    return counts.map((v, i) => ({
      label: MONTHS[i]!.slice(0, 3),
      fullLabel: `${MONTHS[i]} ${chartYear}`,
      value: v,
      current: i === curMonth,
      tip: <>{MONTHS[i]} {chartYear}: <b>{v}</b> {v === 1 ? "game" : "games"}</>,
    }));
  }, [shown, chartYear, today]);

  const columns = useMemo<Column<Item>[]>(
    () => [
      {
        id: "title",
        header: "Title",
        width: 240,
        frozen: true,
        sort: (r) => r.game.title,
        cell: (r) => (
          <span className="ttl">
            <span className="t">{r.game.title}</span>
            {r.row?.hundredPercent ? <span className="badge100" title="Finished at 100%">100%</span> : null}
          </span>
        ),
      },
      {
        id: "date",
        header: "Completed on",
        width: 145,
        sort: (r) => r.row?.completedOn ?? null,
        cell: (r) =>
          r.row ? (
            <>
              {shortDate(r.row.completedOn, today)}
              <span className="ago">{ago(r.row.daysAgo)}</span>
            </>
          ) : (
            <span className="muted">No completion record</span>
          ),
      },
      { id: "platform", header: "Platform", hideOnPhone: true, width: 100, sort: (r) => r.game.platform, filter: { value: (r) => r.game.platform ?? "None" }, cell: (r) => r.game.platform ?? <span className="muted">—</span> },
      { id: "played", header: "Played", width: 80, align: "right", sort: (r) => r.row?.playedMin, cell: (r) => formatDuration(r.row?.playedMin) },
      { id: "hltb", header: "HLTB main", width: 95, align: "right", hideOnPhone: true, sort: (r) => r.row?.hltbMainUsed, cell: (r) => formatDuration(r.row?.hltbMainUsed) },
      {
        id: "pace",
        header: "Pace vs HLTB",
        width: 125,
        align: "right",
        hideOnPhone: true,
        sort: (r) => r.row?.paceVsHltb,
        cell: (r) => (
          <>
            {formatRatio(r.row?.paceVsHltb)}
            {r.row?.paceFlag ? (
              <span className={`pace-flag ${r.row.paceFlag}`}>
                <Icon icon={r.row.paceFlag === "slow" ? ArrowUp : ArrowDown} />
                {r.row.paceFlag === "slow" ? "slower" : "faster"}
              </span>
            ) : null}
          </>
        ),
      },
      {
        id: "score",
        header: "Score",
        width: 180,
        sort: (r) => r.row?.score,
        // Rating label shares the score cell; its facet filters by label.
        filter: { value: (r) => r.row?.ratingLabel ?? "Unrated", name: "Rating" },
        cell: (r) =>
          r.completion ? (
            <span className="score-cell">
              <ScoreCell completionId={r.completion.id} title={r.game.title} score={r.row?.score ?? null} stars={r.row?.stars ?? null} />
              {r.row?.ratingLabel ? <span className="rating-l hide-sm">{r.row.ratingLabel}</span> : null}
            </span>
          ) : (
            <span className="muted">—</span>
          ),
      },
      ...(anyTags ? [{ id: "tags", header: "Tags", width: 190, hideOnPhone: true, cell: (r: Item) => <TagChips tags={r.game.tags} /> } satisfies Column<Item>] : []),
      { id: "rec", header: "Recommend", width: 90, hideOnPhone: true, filter: { value: (r) => r.row?.recommend ?? "Not set" }, sort: (r) => r.row?.recommend, cell: (r) => r.row?.recommend ?? <span className="muted">—</span> },
      { id: "ach", header: "Achievements", width: 95, hideOnPhone: true, cell: (r) => (r.row?.achievementsLabel && r.row.achievementsLabel !== "-" ? r.row.achievementsLabel : <span className="muted">—</span> ) },
    ],
    [today, anyTags],
  );

  if (q.isError) return <><PageHead title="Completed" /><ErrorState error={q.error} retry={() => void q.refetch()} /></>;
  if (!rows)
    return (
      <>
        <PageHead title="Completed" />
        <Skeleton rows={8} />
      </>
    );

  const totalMin = rows.reduce((s, r) => s + (r.row?.playedMin ?? 0), 0);
  const sub = rows.length === 0 ? "Nothing finished yet." : `${rows.length} ${rows.length === 1 ? "game" : "games"}, ${formatDuration(totalMin)} logged`;

  if (rows.length === 0)
    return (
      <>
        <PageHead title="Completed" sub={sub} />
        <div className="pn">
          <EmptyState title="No finished games yet." action={<Link to="/playing" className="btn primary">Go to now playing</Link>}>
            Mark a game complete from Now playing and it will appear here.
          </EmptyState>
        </div>
      </>
    );

  return (
    <>
      <PageHead title="Completed" sub={sub} />
      <div className="cp-strip">
        <div className="seg-ctl lg" role="group" aria-label="Year">
          {years.map((y) => (
            <button key={y} aria-pressed={year === y} onClick={() => setYearSel(y)} className="num">
              {y}
            </button>
          ))}
          <button aria-pressed={year === "all"} onClick={() => setYearSel("all")}>
            All
          </button>
        </div>
        <TagFilter options={tagOpts} selected={tagSel} onChange={setTagSel} />
        <input className="inp srch-inp" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search titles" aria-label="Search completed titles" />
      </div>
      <Panel title="Finished per month" hue="done" aside={String(chartYear)} className="cp-chart">
        <MonthBars bars={bars} ariaLabel={`Games finished per month in ${chartYear}`} />
      </Panel>
      <div className="cp-table">
      <DataTable
        rows={inYear}
        columns={columns}
        getId={(r) => r.completion?.id ?? `g${r.game.id}`}
        label="Completed games"
        fill={false}
        minWidth={1340}
        search={needle || tagSel.length ? (r) => hasAnyTag(r.game, tagSel) && r.game.title.toLowerCase().includes(needle) : undefined}
        initialSort={{ id: "date", desc: true }}
        onOpen={(r) => drawer.open(r.game.id)}
        empty={
          inYear.length === 0 ? (
            <EmptyState title={`Nothing finished in ${year}.`} action={<button className="btn" onClick={() => setYearSel("all")}>Show all years</button>}>
              Pick another year, or mark a game complete.
            </EmptyState>
          ) : undefined
        }
        toolbar={(ctx) => (ctx.chips ? <div className="cp-strip">{ctx.chips}</div> : null)}
        status={(ctx) => {
          const scored = ctx.rows.map((r) => r.row?.score).filter((s): s is number => s != null);
          const hours = ctx.rows.reduce((s, r) => s + (r.row?.playedMin ?? 0), 0);
          return (
            <>
              <span><b>{ctx.rows.length}</b> {ctx.rows.length === 1 ? "game" : "games"}</span>
              <span><b>{formatDuration(hours)}</b> logged</span>
              <span>Average score <b>{scored.length ? formatNumber(scored.reduce((a, b) => a + b, 0) / scored.length, 1) : "—"}</b></span>
            </>
          );
        }}
      />
      </div>
    </>
  );
}

import { Link } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, LayoutGrid, Rows3 } from "lucide-react";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { formatDuration, formatNumber, formatRatio } from "@gt/core";
import { MonthBars, type MonthBar } from "../components/charts/index.ts";
import { ago, shortDate } from "../lib/dates.ts";
import { ScoreCell } from "../components/completed/ScoreCell.tsx";
import { TagChips } from "../components/tags/TagChips.tsx";
import { TagFilter } from "../components/tags/TagFilter.tsx";
import { hasAnyTag, tagOptions } from "../components/tags/helpers.ts";
import { DataTable, type Column } from "../components/DataTable.tsx";
import { EmptyState, ErrorState, GameArt, Icon, PageHead, Panel, Stars } from "../components/ui.tsx";
import { useCompleted, useCounts, useSettings } from "../lib/queries.ts";
import type { CompletedView } from "../lib/types.ts";
import { useOpenGame } from "../router.tsx";
import "../styles/completed.css";

type Item = CompletedView["rows"][number];
type View = "table" | "grid";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const VIEW_KEY = "gt.completed.view";
const getItemId = (r: Item) => r.completion?.id ?? `g${r.game.id}`;
const NO_ROWS: Item[] = [];

function readView(): View {
  try {
    return localStorage.getItem(VIEW_KEY) === "grid" ? "grid" : "table";
  } catch {
    return "table";
  }
}

/** A column is worth showing only when some row has a value for it. */
const anyRow = (rows: Item[], f: (r: Item) => unknown) => rows.some((r) => f(r) != null && f(r) !== "" && f(r) !== "-");

export function CompletedPage() {
  const q = useCompleted();
  const settings = useSettings();
  const counts = useCounts();
  const openGame = useOpenGame();
  const [yearSel, setYearSel] = useState<number | "all" | null>(null);
  const [search, setSearch] = useState("");
  const [tagSel, setTagSel] = useState<string[]>([]);
  const [view, setViewState] = useState<View>(readView);
  const setView = (v: View) => {
    setViewState(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* the choice just lasts for this visit */
    }
  };

  const loaded = q.data?.rows;
  const rows = loaded ?? NO_ROWS;
  const today = q.data?.today ?? "";
  const years = useMemo(() => [...new Set(rows.map((r) => r.row?.year).filter((y): y is number => y != null))].sort((a, b) => b - a), [rows]);
  const statsYear = settings.data?.effectiveStatsYear;
  const year: number | "all" = yearSel ?? (statsYear != null && years.includes(statsYear) ? statsYear : "all");
  const inYear = useMemo(() => rows.filter((r) => year === "all" || r.row?.year === year), [rows, year]);
  const needle = search.trim().toLowerCase();
  const shown = useMemo(() => inYear.filter((r) => hasAnyTag(r.game, tagSel) && (!needle || r.game.title.toLowerCase().includes(needle))), [inYear, needle, tagSel]);
  const sorted = useGridOrder(shown, view === "grid");
  const tagOpts = useMemo(() => tagOptions(rows.map((r) => r.game)), [rows]);
  // Optional columns only appear once some game has a value for them.
  const anyTags = tagOpts.length > 0;
  const has = useMemo(
    () => ({
      played: anyRow(rows, (r) => r.row?.playedMin),
      hltb: anyRow(rows, (r) => r.row?.hltbMainUsed),
      pace: anyRow(rows, (r) => r.row?.paceVsHltb),
      rec: anyRow(rows, (r) => r.row?.recommend),
      ach: anyRow(rows, (r) => r.row?.achievementsLabel),
    }),
    [rows],
  );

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
        frozen: true,
        sort: (r) => r.game.title,
        cell: (r) => (
          <span className="ttl">
            <GameArt game={r.game} w={64} />
            <span className="t" title={r.game.title}>
              {r.game.title}
            </span>
            {r.row?.hundredPercent ? <span className="badge100" title="Finished at 100%">100%</span> : null}
          </span>
        ),
      },
      {
        id: "date",
        header: "Completed on",
        width: 108,
        sort: (r) => r.row?.completedOn ?? null,
        cell: (r) => (r.row ? <span title={ago(r.row.daysAgo)}>{shortDate(r.row.completedOn, today)}</span> : <span className="muted">No completion record</span>),
      },
      { id: "platform", header: "Platform", hideOnPhone: true, width: 112, sort: (r) => r.game.platform, filter: { value: (r) => r.game.platform ?? "None" }, cell: (r) => r.game.platform ?? <span className="muted">—</span> },
      ...(has.played ? [{ id: "played", header: "Played", width: 76, align: "right", sort: (r: Item) => r.row?.playedMin, cell: (r: Item) => (r.row?.playedMin == null ? <span className="dash">—</span> : formatDuration(r.row.playedMin)) } satisfies Column<Item>] : []),
      ...(has.hltb ? [{ id: "hltb", header: "HLTB main", width: 92, align: "right", hideOnPhone: true, sort: (r: Item) => r.row?.hltbMainUsed, cell: (r: Item) => (r.row?.hltbMainUsed == null ? <span className="dash">—</span> : formatDuration(r.row.hltbMainUsed)) } satisfies Column<Item>] : []),
      ...(has.pace
        ? [
            {
              id: "pace",
              header: "Pace vs HLTB",
              width: 132,
              align: "right",
              hideOnPhone: true,
              sort: (r: Item) => r.row?.paceVsHltb,
              cell: (r: Item) =>
                r.row?.paceVsHltb == null ? (
                  <span className="dash">—</span>
                ) : (
                  <span className="pace">
                    {r.row.paceFlag ? (
                      <span className={`pace-flag ${r.row.paceFlag}`}>
                        <Icon icon={r.row.paceFlag === "slow" ? ArrowUp : ArrowDown} />
                        {r.row.paceFlag === "slow" ? "slower" : "faster"}
                      </span>
                    ) : null}
                    {formatRatio(r.row.paceVsHltb)}
                  </span>
                ),
            } satisfies Column<Item>,
          ]
        : []),
      {
        id: "score",
        header: "Score",
        width: 188,
        sort: (r) => r.row?.score,
        // Rating label shares the score cell; its facet filters by label.
        filter: { value: (r) => r.row?.ratingLabel ?? "Unrated", name: "Rating" },
        cell: (r) =>
          r.completion ? (
            <span className="score-cell">
              <ScoreCell completionId={r.completion.id} title={r.game.title} score={r.row?.score ?? null} stars={r.row?.stars ?? null} />
              {r.row?.ratingLabel ? <span className="rating-l">{r.row.ratingLabel}</span> : null}
            </span>
          ) : (
            <span className="muted">—</span>
          ),
      },
      ...(anyTags ? [{ id: "tags", header: "Tags", width: 170, hideOnPhone: true, cell: (r: Item) => <TagChips tags={r.game.tags} /> } satisfies Column<Item>] : []),
      ...(has.rec ? [{ id: "rec", header: "Recommend", width: 96, hideOnPhone: true, filter: { value: (r: Item) => r.row?.recommend ?? "Not set" }, sort: (r: Item) => r.row?.recommend, cell: (r: Item) => r.row?.recommend ?? <span className="muted">—</span> } satisfies Column<Item>] : []),
      ...(has.ach
        ? [{ id: "ach", header: "Achievements", width: 104, hideOnPhone: true, cell: (r: Item) => (r.row?.achievementsLabel && r.row.achievementsLabel !== "-" ? r.row.achievementsLabel : <span className="muted">—</span>) } satisfies Column<Item>]
        : []),
    ],
    [today, anyTags, has],
  );

  const onOpenRow = useCallback((r: Item) => openGame(r.game.id), [openGame]);
  const tableSearch = useMemo(
    () => (needle || tagSel.length ? (r: Item) => hasAnyTag(r.game, tagSel) && r.game.title.toLowerCase().includes(needle) : undefined),
    [needle, tagSel],
  );
  /** Phone card row: art, title, the date and score, and where it was played. */
  const card = useCallback(
    (r: Item, open: (row: Item) => void) => (
      <>
        <GameArt game={r.game} w={64} />
        <button type="button" className="bc-t" onClick={() => open(r)}>
          {r.game.title}
        </button>
        <div className="bc-facts">
          {r.row ? <span>{shortDate(r.row.completedOn, today)}</span> : null}
          {r.completion ? <ScoreCell completionId={r.completion.id} title={r.game.title} score={r.row?.score ?? null} stars={r.row?.stars ?? null} /> : null}
          {r.game.platform ? <span>{r.game.platform}</span> : null}
          {r.row?.playedMin != null ? <span>{formatDuration(r.row.playedMin)}</span> : null}
          {r.row?.hundredPercent ? <span className="badge100">100%</span> : null}
        </div>
      </>
    ),
    [today],
  );

  if (q.isError)
    return (
      <>
        <PageHead title="Completed" />
        <ErrorState error={q.error} retry={() => void q.refetch()} />
      </>
    );

  const loading = !loaded;
  const totalMin = rows.reduce((s, r) => s + (r.row?.playedMin ?? 0), 0);
  const sub = loading ? (
    <span className="skel" aria-hidden="true" style={{ display: "inline-block", width: 190, height: 14, verticalAlign: "middle" }} />
  ) : rows.length === 0 ? (
    "Nothing finished yet."
  ) : (
    `${rows.length} ${rows.length === 1 ? "game" : "games"}, ${formatDuration(totalMin)} logged`
  );

  if (!loading && rows.length === 0)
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

  const yearSeg = (
    <div className="seg-ctl" role="group" aria-label="Year">
      {years.map((y) => (
        <button key={y} aria-pressed={year === y} onClick={() => setYearSel(y)} className="num">
          {y}
        </button>
      ))}
      <button aria-pressed={year === "all"} onClick={() => setYearSel("all")}>
        All
      </button>
    </div>
  );
  const bar = (chips: ReactNode) => (
    <div className="cp-bar">
      <input className="inp srch-inp" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search titles" aria-label="Search completed titles" />
      <TagFilter options={tagOpts} selected={tagSel} onChange={setTagSel} />
      {chips}
      <div className="seg-ctl dens" role="group" aria-label="View">
        <button type="button" aria-pressed={view === "table"} aria-label="Table view" title="Table view" onClick={() => setView("table")}>
          <Icon icon={Rows3} />
        </button>
        <button type="button" aria-pressed={view === "grid"} aria-label="Grid view" title="Grid view" onClick={() => setView("grid")}>
          <Icon icon={LayoutGrid} />
        </button>
      </div>
    </div>
  );

  return (
    <>
      <PageHead title="Completed" sub={sub} />
      <Panel title="Finished per month" hue="done" actions={yearSeg} className="cp-chart">
        <MonthBars bars={bars} ariaLabel={`Games finished per month in ${chartYear}`} />
      </Panel>
      {view === "grid" && !loading ? (
        <>
          {bar(null)}
          <CompletedGrid items={sorted} today={today} onOpen={onOpenRow} />
        </>
      ) : (
      <div className="cp-table">
        <DataTable
          rows={inYear}
          columns={columns}
          getId={getItemId}
          label="Completed games"
          fill={false}
          density="comfortable"
          minWidth={0}
          search={tableSearch}
          initialSort={{ id: "date", desc: true }}
          onOpen={onOpenRow}
          card={card}
          loading={loading}
          skeletonRows={Math.min(counts.data?.completed ?? 12, 40)}
          skeletonArt={64}
          empty={
            inYear.length === 0 ? (
              <EmptyState title={`Nothing finished in ${year}.`} action={<button className="btn" onClick={() => setYearSel("all")}>Show all years</button>}>
                Pick another year, or mark a game complete.
              </EmptyState>
            ) : undefined
          }
          toolbar={(ctx) => bar(ctx.chips)}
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
      )}
    </>
  );
}

/** Newest first, only computed while the grid is showing. */
function useGridOrder(items: Item[], on: boolean): Item[] {
  return useMemo(() => (on ? [...items].sort((a, b) => (b.row?.completedOn ?? "").localeCompare(a.row?.completedOn ?? "")) : items), [items, on]);
}

/** Grid view: one art card per finished game, newest first. */
function CompletedGrid({ items, today, onOpen }: { items: Item[]; today: string; onOpen: (r: Item) => void }) {
  if (items.length === 0) return <p className="cg-empty">No games match these filters.</p>;
  return (
    <ul className="cg" aria-label="Completed games">
      {items.map((r) => (
        <li key={getItemId(r)}>
          <button type="button" className="cg-card" onClick={() => onOpen(r)}>
            <GameArt game={r.game} variant="card" style={{ width: "100%" }} />
            <span className="cg-t">
              <span className="t">{r.game.title}</span>
              {r.row?.hundredPercent ? <span className="badge100">100%</span> : null}
            </span>
            <span className="cg-m">
              <span>{r.row ? shortDate(r.row.completedOn, today) : "No completion record"}</span>
              {r.row?.score != null ? (
                <span className="cg-s">
                  <b>{r.row.score}</b>
                  <Stars value={r.row.stars} />
                </span>
              ) : null}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

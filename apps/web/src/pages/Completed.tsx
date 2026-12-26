import { useNavigate, useSearch } from "@tanstack/react-router";
import { ArrowDown, ArrowUp, MemoryStick, Users } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { costPerHourMinor, formatDuration, formatMinor, formatNumber, formatPaid, formatRatio, nameKey } from "@gt/core";
import { MonthBars, type MonthBar } from "../components/charts/index.ts";
import { ago, shortDate } from "../lib/dates.ts";
import { storyText } from "../lib/story.ts";
import { ScoreCell } from "../components/completed/ScoreCell.tsx";
import { moneyKey } from "../components/price/moneyKey.ts";
import { TagChips } from "../components/tags/TagChips.tsx";
import { TagFilter } from "../components/tags/TagFilter.tsx";
import { PickFilter } from "../components/tags/PickFilter.tsx";
import { hasAnyTag, recount, tagOptions } from "../components/tags/helpers.ts";
import { applyFilters } from "../components/table/facets.ts";
import { DataTable, type Column, type WallConfig } from "../components/DataTable.tsx";
import { CoverCard, WallHeading } from "../components/completed/CoverWall.tsx";
import { coverName, coverWidth, yearSections } from "../components/completed/wall.ts";
import { CompletedBar } from "../components/completed/CompletedBar.tsx";
import { useViewPref, ViewSwitcher, type GalleryConfig } from "../components/views/index.ts";
import { AddGameButton } from "../components/editor/AddGameButton.tsx";
import { StartPlayingDialog } from "../components/actions/StartPlayingDialog.tsx";
import type { SwipeActions } from "../components/rows/useSwipe.tsx";
import { EmptyState, ErrorState, GameArt, Icon, PageHead, Panel, Skel, Stars } from "../components/ui.tsx";
import { useCompleted, useCounts, useEnrich, useSettings } from "../lib/queries.ts";
import type { CompletedView } from "../lib/types.ts";
import { usePhone } from "../lib/use-media.ts";
import { useOpenGame, type RootSearch } from "../router.tsx";
import { useStyle } from "../lib/theme.ts";
import { useOwnView } from "../components/looks/handheld/useOwnView.ts";
import "../styles/completed.css";
import { salonWall } from "../components/looks/lamplight/salon.tsx";
import { doneSentence } from "../components/looks/lamplight/lampData.ts";
import { PlatformLabel, platformFacet } from "../components/platforms/PlatformIcon.tsx";
import { useShowProgress } from "../components/playing/parts.tsx";
import { FinishedNext } from "../components/playing/NothingOn.tsx";
import { AgainIcon } from "../components/icons/OwnIcon.tsx";

// The Handheld look's own view of finished games, loaded only when it is on.
const CartWall = lazy(() => import("../components/looks/handheld/CartWall.tsx"));

type Item = CompletedView["rows"][number];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const getItemId = (r: Item) => r.completion?.id ?? `g${r.game.id}`;
const getGameId = (r: Item) => r.game.id;
const count = (n: number) => `${n} ${n === 1 ? "game" : "games"}`;
const loggedMin = (rows: Item[]) => rows.reduce((s, r) => s + (r.row?.playedMin ?? 0), 0);
const NO_ROWS: Item[] = [];
/** Whether the game was played with any of the picked people; no pick lets everything through. */
const playedWithAny = (r: Item, names: string[]) => {
  if (!names.length) return true;
  const wanted = new Set(names.map(nameKey));
  return !!r.row?.playedWith?.some((n) => wanted.has(nameKey(n)));
};
const perHourOf = (r: Item) => costPerHourMinor(r.game.paidMinor, r.game.paidCurrency, r.row?.playedMin);

/** A column is worth showing only when some row has a value for it. */
const anyRow = (rows: Item[], f: (r: Item) => unknown) => rows.some((r) => f(r) != null && f(r) !== "" && f(r) !== "-");

export function CompletedPage() {
  const q = useCompleted();
  const settings = useSettings();
  const progress = useShowProgress();
  const counts = useCounts();
  const openGame = useOpenGame();
  const phone = usePhone();
  // Steam's tall covers are only asked for when the server does outside lookups.
  const portraits = useEnrich().data?.enabled === true;
  const [yearSel, setYearSel] = useState<number | "all" | null>(null);
  const [search, setSearch] = useState("");
  const [tagSel, setTagSel] = useState<string[]>([]);
  const [withSel, setWithSel] = useState<string[]>([]);
  const style = useStyle();
  // Lamplight starts on its salon hang until a view is picked; the other looks don't have it, so there it reads as the wall.
  const lamp = style === "lamplight";
  const [stored, setView, storedShown] = useViewPref("completed", lamp ? "salon" : "table");
  const view = !lamp && stored === "salon" ? "wall" : stored;
  const shownView = !lamp && storedShown === "salon" ? "wall" : storedShown;
  const handheld = style === "handheld";
  // Cartridges are Handheld's own view, and what it starts on until you have picked any view here.
  const [cartsPref, setCarts] = useOwnView("gt.completed.carts", () => localStorage.getItem("gt.completed.view") == null);
  const carts = handheld && cartsPref;
  const [subSlot, setSubSlot] = useState<HTMLSpanElement | null>(null);
  const viewSwitch = (className?: string) => (
    <ViewSwitcher
      value={view}
      onChange={(v) => {
        if (handheld) setCarts(false);
        setView(v);
      }}
      className={className}
      wall
      salon={lamp}
      own={handheld ? { label: "Cartridges", icon: MemoryStick, on: carts, onPick: () => setCarts(true) } : undefined}
    />
  );

  const loaded = q.data?.rows;
  const rows = loaded ?? NO_ROWS;
  const today = q.data?.today ?? "";
  const years = useMemo(() => [...new Set(rows.map((r) => r.row?.year).filter((y): y is number => y != null))].sort((a, b) => b - a), [rows]);
  const statsYear = settings.data?.effectiveStatsYear;
  // The wall is a shelf of everything, so it starts on All; the list views start on the stats year.
  const year: number | "all" = yearSel ?? ((carts || shownView !== "wall") && statsYear != null && years.includes(statsYear) ? statsYear : "all");
  const inYear = useMemo(() => rows.filter((r) => year === "all" || r.row?.year === year), [rows, year]);
  const needle = search.trim().toLowerCase();
  const shown = useMemo(() => inYear.filter((r) => hasAnyTag(r.game, tagSel) && playedWithAny(r, withSel) && (!needle || r.game.title.toLowerCase().includes(needle))), [inYear, needle, tagSel, withSel]);
  // The table's column filters, held here because the year switch above the table counts with them.
  const colFilters = useState<Record<string, string[]>>({});
  const tagOpts = useMemo(() => tagOptions(rows.map((r) => r.game)), [rows]);
  // Optional columns only appear once some game has a value for them.
  const anyTags = tagOpts.length > 0;
  const has = useMemo(
    () => ({
      started: anyRow(rows, (r) => r.row?.startedOn),
      played: anyRow(rows, (r) => r.row?.playedMin),
      story: anyRow(rows, (r) => r.row?.storyMin),
      hltb: anyRow(rows, (r) => r.row?.hltbMainUsed),
      pace: anyRow(rows, (r) => r.row?.paceVsHltb),
      rec: anyRow(rows, (r) => r.row?.recommend),
      ach: anyRow(rows, (r) => r.row?.achievementsLabel),
      paid: anyRow(rows, (r) => r.game.paidMinor),
      perHour: anyRow(rows, perHourOf),
      with: rows.some((r) => !!r.row?.playedWith?.length),
    }),
    [rows],
  );

  // One spelling for each person, so "sam" and "Sam" are one choice in the filter.
  const spelling = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rows) for (const n of r.row?.playedWith ?? []) if (!m.has(nameKey(n))) m.set(nameKey(n), n);
    return m;
  }, [rows]);
  /** Who is in these rows, most games first, for the "Played with" filter. */
  const peopleIn = (list: Item[]) => {
    const games = new Map<string, Set<number>>();
    for (const r of list) for (const n of r.row?.playedWith ?? []) (games.get(nameKey(n)) ?? games.set(nameKey(n), new Set()).get(nameKey(n))!).add(r.game.id);
    return [...spelling].map(([key, name]) => ({ name, count: games.get(key)?.size ?? 0 })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  };
  // `?with=` (Dashboard, "Who you play with") starts on every year, filtered to that person, then tidies the URL.
  const withParam = (useSearch({ strict: false }) as RootSearch).with;
  const navigate = useNavigate();
  const clearColumnFilters = colFilters[1];
  useEffect(() => {
    if (!withParam || !loaded) return;
    setYearSel("all");
    setSearch("");
    setTagSel([]);
    clearColumnFilters({});
    setWithSel([spelling.get(nameKey(withParam)) ?? withParam]);
    void navigate({ to: ".", replace: true, search: (prev: Record<string, unknown>) => ({ ...prev, with: undefined }) } as never);
  }, [withParam, loaded, spelling, clearColumnFilters, navigate]);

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
        sort: (r) => r.game.title.toLowerCase(),
        csv: (r) => r.game.title,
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
      ...(has.started
        ? [{ id: "started", header: "Started", width: 100, hideOnPhone: true, sort: (r: Item) => r.row?.startedOn ?? null, csv: (r: Item) => r.row?.startedOn ?? null, cell: (r: Item) => (r.row?.startedOn ? shortDate(r.row.startedOn, today) : <span className="dash">—</span>) } satisfies Column<Item>]
        : []),
      {
        id: "date",
        header: "Completed on",
        width: 100,
        sort: (r) => r.row?.completedOn ?? null,
        csv: (r) => r.row?.completedOn ?? "",
        cell: (r) => (r.row ? <span title={ago(r.row.daysAgo)}>{shortDate(r.row.completedOn, today)}</span> : <span className="muted">No completion record</span>),
      },
      ...(has.started
        ? [{ id: "days", header: "Days to finish", width: 104, align: "right", hideOnPhone: true, sort: (r: Item) => r.row?.daysToFinish ?? null, csv: (r: Item) => r.row?.daysToFinish ?? null, cell: (r: Item) => (r.row?.daysToFinish == null ? <span className="dash">—</span> : r.row.daysToFinish) } satisfies Column<Item>]
        : []),
      { id: "platform", header: "Platform", hideOnPhone: true, width: 130, sort: (r) => r.game.platform, csv: (r) => r.game.platform ?? "", filter: { value: (r) => r.game.platform ?? "None", label: platformFacet }, cell: (r) => (r.game.platform ? <PlatformLabel name={r.game.platform} /> : <span className="muted">—</span>) },
      ...(has.played || has.story ? [{ id: "played", header: "Played", width: has.story ? 96 : 76, align: "right", sort: (r: Item) => r.row?.playedMin, csv: (r: Item) => (r.row?.playedMin == null ? "" : formatDuration(r.row.playedMin)), cell: (r: Item) => (
        <>
          {r.row?.playedMin == null ? <span className="dash">—</span> : formatDuration(r.row.playedMin)}
          {r.row?.storyMin != null ? <span className="story-line">{storyText(r.row.storyMin)}</span> : null}
        </>
      ) } satisfies Column<Item>] : []),
      ...(has.paid ? [{ id: "paid", header: "Paid", width: 84, align: "right", hideOnPhone: true, sort: (r: Item) => moneyKey(r.game.paidMinor, r.game.paidCurrency), csv: (r: Item) => formatPaid(r.game.paidMinor, r.game.paidCurrency), cell: (r: Item) => formatPaid(r.game.paidMinor, r.game.paidCurrency) || <span className="dash">—</span> } satisfies Column<Item>] : []),
      ...(has.perHour ? [{ id: "perhour", header: "Per hour", width: 88, align: "right", hideOnPhone: true, sort: (r: Item) => moneyKey(perHourOf(r), r.game.paidCurrency), csv: (r: Item) => (perHourOf(r) === null ? "" : formatMinor(perHourOf(r), r.game.paidCurrency!)), cell: (r: Item) => (perHourOf(r) === null ? <span className="dash">—</span> : formatMinor(perHourOf(r), r.game.paidCurrency!)) } satisfies Column<Item>] : []),
      ...(has.hltb ? [{ id: "hltb", header: "HLTB main", width: 92, align: "right", hideOnPhone: true, sort: (r: Item) => r.row?.hltbMainUsed, csv: (r: Item) => (r.row?.hltbMainUsed == null ? "" : formatDuration(r.row.hltbMainUsed)), cell: (r: Item) => (r.row?.hltbMainUsed == null ? <span className="dash">—</span> : formatDuration(r.row.hltbMainUsed)) } satisfies Column<Item>] : []),
      // Your time against How Long to Beat's is a progress figure: only with progress on.
      ...(progress && has.pace
        ? [
            {
              id: "pace",
              header: "Pace vs HLTB",
              width: 128,
              align: "right",
              hideOnPhone: true,
              sort: (r: Item) => r.row?.paceVsHltb,
              csv: (r: Item) => (r.row?.paceVsHltb == null ? "" : `${formatRatio(r.row.paceVsHltb)}${r.row.paceFlag ? ` (${r.row.paceFlag === "slow" ? "slower" : "faster"})` : ""}`),
              cell: (r: Item) =>
                r.row?.paceVsHltb == null ? (
                  <span className="dash">—</span>
                ) : (
                  <span className="cp-pace">
                    <span className="pace-slot">
                      {r.row.paceFlag ? (
                        <span className={`pace-flag ${r.row.paceFlag}`}>
                          <Icon icon={r.row.paceFlag === "slow" ? ArrowUp : ArrowDown} />
                          {r.row.paceFlag === "slow" ? "slower" : "faster"}
                        </span>
                      ) : null}
                    </span>
                    <b>{formatRatio(r.row.paceVsHltb)}</b>
                  </span>
                ),
            } satisfies Column<Item>,
          ]
        : []),
      {
        id: "score",
        header: "Score",
        width: 180,
        sort: (r) => r.row?.score,
        csv: (r) => (r.row?.score == null ? "" : `${r.row.score}${r.row.ratingLabel ? ` (${r.row.ratingLabel})` : ""}`),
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
      ...(anyTags ? [{ id: "tags", header: "Tags", width: 170, hideOnPhone: true, csv: (r: Item) => r.game.tags.join("; "), cell: (r: Item) => <TagChips tags={r.game.tags} /> } satisfies Column<Item>] : []),
      ...(has.with
        ? [
            {
              id: "with",
              header: "Played with",
              width: 170,
              hideOnPhone: true,
              sort: (r: Item) => r.row?.playedWith?.join(", ").toLowerCase() || null,
              csv: (r: Item) => r.row?.playedWith?.join("; ") ?? "",
              cell: (r: Item) => (r.row?.playedWith?.length ? <span title={r.row.playedWith.join(", ")}>{r.row.playedWith.join(", ")}</span> : <span className="muted">—</span>),
            } satisfies Column<Item>,
          ]
        : []),
      ...(has.rec ? [{ id: "rec", header: "Recommend", width: 88, hideOnPhone: true, filter: { value: (r: Item) => r.row?.recommend ?? "Not set" }, sort: (r: Item) => r.row?.recommend, csv: (r: Item) => r.row?.recommend ?? "", cell: (r: Item) => r.row?.recommend ?? <span className="muted">—</span> } satisfies Column<Item>] : []),
      ...(has.ach
        ? [{ id: "ach", header: "Achievements", width: 96, hideOnPhone: true, csv: (r: Item) => (r.row?.achievementsLabel && r.row.achievementsLabel !== "-" ? r.row.achievementsLabel : ""), cell: (r: Item) => (r.row?.achievementsLabel && r.row.achievementsLabel !== "-" ? r.row.achievementsLabel : <span className="muted">—</span>) } satisfies Column<Item>]
        : []),
    ],
    [today, anyTags, has, progress],
  );

  // What each year and tag would show: the search, column filters and the other choice apply, never its own.
  const byName = (r: Item) => !needle || r.game.title.toLowerCase().includes(needle);
  const forYears = applyFilters(rows.filter((r) => byName(r) && hasAnyTag(r.game, tagSel) && playedWithAny(r, withSel)), columns, colFilters[0]);
  const yearCount = (y: number | "all") => (y === "all" ? forYears.length : forYears.filter((r) => r.row?.year === y).length);
  const tagChoices = recount(tagOpts, applyFilters(inYear.filter((r) => byName(r) && playedWithAny(r, withSel)), columns, colFilters[0]).map((r) => r.game));
  const peopleChoices = peopleIn(applyFilters(inYear.filter((r) => byName(r) && hasAnyTag(r.game, tagSel)), columns, colFilters[0]));
  const clearFilters = () => {
    setYearSel("all");
    setSearch("");
    setTagSel([]);
    setWithSel([]);
  };
  const onOpenRow = useCallback((r: Item) => openGame(r.game.id), [openGame]);
  const [replaying, setReplaying] = useState<Item["game"] | null>(null);
  /** Phone rows: swipe left to play it again. */
  const swipe = useCallback(
    (r: Item): SwipeActions => ({ end: { label: "Play again", name: `Play again: ${r.game.title}`, icon: AgainIcon, run: () => setReplaying(r.game) } }),
    [],
  );
  const tableSearch = useMemo(
    () => (needle || tagSel.length || withSel.length ? (r: Item) => hasAnyTag(r.game, tagSel) && playedWithAny(r, withSel) && r.game.title.toLowerCase().includes(needle) : undefined),
    [needle, tagSel, withSel],
  );
  /** Gallery card: art, title, completion date and score. */
  const gallery = useMemo<GalleryConfig<Item>>(
    () => ({
      art: (r) => r.game,
      title: (r) => r.game.title,
      badges: (r) => (r.row?.hundredPercent ? <span className="badge100" title="Finished at 100%">100%</span> : null),
      facts: (r) => (
        <>
          <span>{r.row ? shortDate(r.row.completedOn, today) : "No completion record"}</span>
          {r.row?.score != null ? (
            <span className="cg-s">
              <b>{r.row.score}</b>
              <Stars value={r.row.stars} />
            </span>
          ) : null}
        </>
      ),
    }),
    [today],
  );
  /** The cover wall: portrait covers, by year finished while sorted by date. */
  const wall = useMemo<WallConfig<Item>>(() => {
    const detailsId = (r: Item) => `cw-${getItemId(r)}`;
    return {
      art: (r) => r.game,
      title: (r) => r.game.title,
      name: (r) => coverName(r.game.title, r.row?.score, r.row?.year, r.row?.hundredPercent),
      describedBy: detailsId,
      cover: (r, peek) => <CoverCard item={r} today={today} portraits={portraits} peek={peek} detailsId={detailsId(r)} />,
      cardWidth: coverWidth,
      sections: (sorted, sort) =>
        yearSections(sorted, (r) => r.row?.year, sort)?.map(({ year: y, rows: list }) => {
          const title = y == null ? "No date" : String(y);
          const hours = list.some((r) => r.row?.playedMin != null) ? `${formatDuration(loggedMin(list))} logged` : "no hours logged";
          return { key: title, label: title, rows: list, heading: <WallHeading title={title} summary={`${count(list.length)}, ${hours}`} /> };
        }) ?? null,
    };
  }, [today, portraits]);
  const salon = useMemo(() => salonWall(today, shown.length), [today, shown.length]);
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
          {r.game.platform ? <PlatformLabel name={r.game.platform} /> : null}
          {r.row?.playedMin != null ? <span>{formatDuration(r.row.playedMin)}</span> : null}
          {r.row?.storyMin != null ? <span>{storyText(r.row.storyMin)}</span> : null}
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
  const totalMin = loggedMin(rows);
  const yearMin = loggedMin(inYear);
  const sub = loading ? (
    <span className="skel" aria-hidden="true" style={{ display: "inline-block", width: 190, height: 14, verticalAlign: "middle" }} />
  ) : rows.length === 0 ? (
    "Nothing finished yet."
  ) : year === "all" ? (
    `${count(rows.length)}, ${formatDuration(totalMin)} logged`
  ) : inYear.length === rows.length ? (
    `${count(rows.length)} in ${year}, ${formatDuration(totalMin)} logged`
  ) : (
    `${count(inYear.length)} in ${year}, ${formatDuration(yearMin)} logged. ${rows.length} in total.`
  );

  if (!loading && rows.length === 0)
    return (
      <>
        <PageHead title="Completed" sub={sub}>
          <AddGameButton status="completed" primary />
        </PageHead>
        <div className="pn">
          <EmptyState title="No finished games yet." action={<FinishedNext />}>
            {counts.data?.playing === 0 ? "Games you finish show up here. You can also add one you finished before." : "Mark a game complete from Now playing and it will appear here."}
          </EmptyState>
        </div>
      </>
    );

  const yearSeg = (
    <div className="seg-ctl" role="group" aria-label="Year">
      {[...years, "all" as const].map((y) => (
        <button key={y} type="button" aria-pressed={year === y} onClick={() => setYearSel(y)} className={`num${yearCount(y) === 0 ? " is-zero" : ""}`}>
          {y === "all" ? "All" : y} <span className="muted">{yearCount(y)}</span>
        </button>
      ))}
    </div>
  );
  const bar = (chips: ReactNode, tools: ReactNode) => (
    <div className="cp-bar">
      <input className="inp srch-inp" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search titles" aria-label="Search completed titles" data-filter-search />
      <TagFilter options={tagChoices} selected={tagSel} onChange={setTagSel} />
      <PickFilter options={peopleChoices} selected={withSel} onChange={setWithSel} icon={Users} word="Played with" menuLabel="Filter by who you played with" keyOf={nameKey} />
      {chips}
      {phone ? null : viewSwitch("cp-view")}
      {tools}
    </div>
  );

  return (
    <>
      <PageHead title="Completed" sub={carts && !loading ? <span ref={setSubSlot} /> : lamp && !loading ? doneSentence(inYear.map((r) => ({ title: r.game.title, score: r.row?.score ?? null, playedMin: r.row?.playedMin ?? null })), year) : sub}>
        <AddGameButton status="completed" primary />
      </PageHead>
      {carts ? null : (
        <Panel title="Finished per month" hue="done" actions={yearSeg} className="cp-chart">
          <MonthBars bars={bars} ariaLabel={`Games finished per month in ${chartYear}`} />
        </Panel>
      )}
      <div className={`cp-table${shownView === "salon" ? " is-salon" : ""}`}>
        <DataTable
          rows={inYear}
          columns={columns}
          getId={getItemId}
          gameId={getGameId}
          selectable
          after={(ctx) => {
            return ctx.selected.length ? <CompletedBar rows={ctx.selected} onClear={ctx.clearSelection} /> : null;
          }}
          label="Completed games"
          tableId="completed"
          fill={false}
          density="comfortable"
          minWidth={0}
          search={tableSearch}
          initialSort={{ id: "date", desc: true }}
          onOpen={onOpenRow}
          card={card}
          swipe={swipe}
          view={shownView === "salon" ? "wall" : shownView}
          gallery={gallery}
          wall={shownView === "salon" ? salon : wall}
          barEnd={phone ? viewSwitch() : null}
          loading={loading}
          skeletonRows={Math.min(counts.data?.completed ?? 12, 40)}
          skeletonArt={64}
          onClear={clearFilters}
          filterState={colFilters}
          custom={
            carts
              ? (ctx) => (
                  <Suspense fallback={<Skel h={360} />}>
                    <CartWall
                      rows={ctx.rows}
                      loading={loading}
                      today={today}
                      year={year}
                      total={rows.length}
                      sort={ctx.sort}
                      setSort={ctx.setSort}
                      sortOptions={columns.filter((c) => c.sort).map((c) => ({ id: c.id, label: c.header, defaultDesc: c.align === "right" }))}
                      yearSeg={yearSeg}
                      switcher={viewSwitch()}
                      subSlot={subSlot}
                      empty={ctx.noMatches}
                      onOpen={openGame}
                    />
                  </Suspense>
                )
              : undefined
          }
          toolbar={(ctx) => bar(ctx.chips, ctx.tableTools)}
          status={(ctx) => {
            const scored = ctx.rows.map((r) => r.row?.score).filter((s): s is number => s != null);
            const hours = loggedMin(ctx.rows);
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
      {replaying ? <StartPlayingDialog game={replaying} onClose={() => setReplaying(null)} /> : null}
    </>
  );
}

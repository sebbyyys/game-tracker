import { AlignJustify, LibraryBig, Plus, Search, SlidersHorizontal, StretchHorizontal } from "lucide-react";
import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { usePhone } from "../lib/use-media.ts";
import { useStyle } from "../lib/theme.ts";
import { useOwnView } from "../components/looks/handheld/useOwnView.ts";
import { pickTip } from "../lib/pickTip.ts";
import { formatDuration, formatPaid, formatRatio, pluralize } from "@gt/core";
import { moneyKey } from "../components/price/moneyKey.ts";
import { Dialog } from "../components/Dialog.tsx";
import { DataTable, type Column, type TableContext } from "../components/DataTable.tsx";
import { useViewPref, ViewSwitcher, WishlistChip, type GalleryConfig, type ViewMode } from "../components/views/index.ts";
import { StartPlayingDialog } from "../components/actions/StartPlayingDialog.tsx";
import { StartAndLogDialog } from "../components/actions/StartAndLogDialog.tsx";
import { MarkCompleteDialog } from "../components/actions/MarkCompleteDialog.tsx";
import type { SwipeActions } from "../components/rows/useSwipe.tsx";
import { openAddGame } from "../components/editor/store.ts";
import { SavedViewChips, SavedViewsButton, useSavedViews, viewKey, type SavedView, type ViewState } from "../components/backlog/SavedViews.tsx";
import { UpNext } from "../components/backlog/UpNext.tsx";
import { Forecast } from "../components/backlog/Forecast.tsx";
import { BulkBar } from "../components/backlog/BulkBar.tsx";
import { KebabTrigger, PriorityTrigger, RowMenus, type OpenRowPop, type Row, type RowPop } from "../components/backlog/cells.tsx";
import { KindSeg, OngoingBadge, OngoingSuggestions } from "../components/backlog/OngoingBits.tsx";
import { KINDS, matchesKind, useKindPref, type Kind } from "../lib/ongoing.ts";
import { CompatBadge, compatRank } from "../components/CompatBadge.tsx";
import { TagChips } from "../components/tags/TagChips.tsx";
import { TagFilter, TagFilterGroup } from "../components/tags/TagFilter.tsx";
import { hasAnyTag, recount, tagOptions } from "../components/tags/helpers.ts";
import { applyFilters } from "../components/table/facets.ts";
import { PriorityLabel, bucketColor, shortBucket } from "../components/backlog/shared.tsx";
import { EmptyState, ErrorState, GameArt, Icon, Kbd, Skel } from "../components/ui.tsx";
import { useBacklog, useCounts, useSettings } from "../lib/queries.ts";
import type { ViewGame } from "../lib/types.ts";
import { useOpenGame, type RootSearch } from "../router.tsx";
import "../styles/backlog.css";
import { PlatformLabel, platformFacet } from "../components/platforms/PlatformIcon.tsx";
import { AgainIcon, StartIcon } from "../components/icons/OwnIcon.tsx";
import { EmptyArt } from "../components/icons/EmptyArt.tsx";

// Lamplight's side preview, loaded only in that look. Its table starts with the columns the preview doesn't repeat.
const LampSleeve = lazy(() => import("../components/looks/lamplight/Sleeve.tsx"));
const LAMP_HIDDEN = ["year", "linux", "next", "full", "ratio", "tags", "score"];
// The Handheld look's own view of the backlog, loaded only when it is on.
const Shelf = lazy(() => import("../components/looks/handheld/Shelf.tsx"));

type Own = "all" | "owned" | "wishlist";
type Density = "comfortable" | "compact";
/** How many games each choice in the toolbar and the phone filter sheet would show. */
type Choices = { own: Record<Own, number>; kind: Record<Kind, number>; tags: { name: string; count: number }[] };
const PRI_ORDER = ["High", "Medium", "Low", "Not set"];
const DENSITY_KEY = "gt.backlog.density";
const SCOPE_KEY = "gt.backlog.scope";
/** What the list starts with: games you own. Wishlist games are in the backlog too (not owned) and show under All or Wishlist only. */
const DEFAULT_SCOPE: Own = "owned";

function readScope(): Own {
  try {
    const v = localStorage.getItem(SCOPE_KEY);
    return v === "all" || v === "owned" || v === "wishlist" ? v : DEFAULT_SCOPE;
  } catch {
    return DEFAULT_SCOPE;
  }
}

const dash = <span className="dash">—</span>;
/** A length of 0 means "no time known yet", so it shows as a dash and sorts with the unknowns, never as "0h 00m". */
const known = (m: number | null | undefined) => (m ? m : null);
const fmt = (m: number | null | undefined) => (known(m) == null ? dash : formatDuration(m!));
const csvDur = (m: number | null | undefined) => (known(m) == null ? "" : formatDuration(m!));
const getRowId = (r: Row) => r.game.id;

/** True when a column carries nothing: no rows yet, or every row has the same value (e.g. every pick rank "=1"). */
const uniform = (rows: Row[], f: (r: Row) => unknown) => rows.length === 0 || rows.every((r) => f(r) === f(rows[0]!));

function readDensity(): Density {
  try {
    return localStorage.getItem(DENSITY_KEY) === "compact" ? "compact" : "comfortable";
  } catch {
    return "comfortable";
  }
}

/** One quiet length marker: a dot in the bucket's colour and its short name, drawn with one element. */
function LengthMark({ bucket, color, ongoing = false }: { bucket: string | null; color: string | undefined; ongoing?: boolean }) {
  if (ongoing) return <span className="lenp" title="Ongoing: no end, so no length">Ongoing</span>;
  if (!bucket) return dash;
  return (
    <span className="lenp" title={bucket} style={color ? ({ "--c": color } as CSSProperties) : undefined}>
      {shortBucket(bucket)}
    </span>
  );
}

export function BacklogPage() {
  const backlog = useBacklog();
  const settings = useSettings();
  const counts = useCounts();
  const openGame = useOpenGame();
  const navigate = useNavigate();
  const phone = usePhone();
  const style = useStyle();
  const lamp = style === "lamplight";
  const handheld = style === "handheld";
  const [q, setQ] = useState("");
  const dq = useDeferredValue(q);
  const [own, setOwnState] = useState<Own>(readScope);
  const setOwn = useCallback((o: Own) => {
    setOwnState(o);
    try {
      localStorage.setItem(SCOPE_KEY, o);
    } catch {
      /* private mode: the choice just lasts for this visit */
    }
  }, []);
  const [kind, setKind] = useKindPref("gt.backlog.kind");
  const [tagSel, setTagSel] = useState<string[]>([]);
  const saved = useSavedViews();
  const [starting, setStarting] = useState<ViewGame | null>(null);
  const [logging, setLogging] = useState<ViewGame | null>(null);
  const [finishing, setFinishing] = useState<ViewGame | null>(null);
  const [sheet, setSheet] = useState(false);
  const [view, setView, shownView] = useViewPref("backlog");
  // The shelf is Handheld's own view and what it starts on.
  const [shelfPref, setShelf] = useOwnView("gt.backlog.shelf");
  const shelf = handheld && shelfPref;
  // Where the shelf puts its sentence and order buttons in the page's bar.
  const [introSlot, setIntroSlot] = useState<HTMLDivElement | null>(null);
  const [sortSlot, setSortSlot] = useState<HTMLDivElement | null>(null);
  const viewSwitch = (
    <ViewSwitcher
      value={view}
      onChange={(v) => {
        if (handheld) setShelf(false);
        setView(v);
      }}
      own={handheld ? { label: "Shelf", icon: LibraryBig, on: shelf, onPick: () => setShelf(true) } : undefined}
    />
  );
  const [density, setDensityState] = useState<Density>(readDensity);
  const setDensity = (d: Density) => {
    setDensityState(d);
    try {
      localStorage.setItem(DENSITY_KEY, d);
    } catch {
      /* private mode: the choice just lasts for this visit */
    }
  };

  // One shared priority / actions menu for every row, anchored to the clicked trigger.
  const [pop, setPop] = useState<RowPop | null>(null);
  const [popOpen, setPopOpen] = useState(false);
  const openPop = useCallback<OpenRowPop>((kind, game, anchor) => {
    setPop({ kind, game, anchor });
    setPopOpen(true);
  }, []);
  const closePop = useCallback(() => setPopOpen(false), []);
  const startGame = useCallback((g: ViewGame) => setStarting(g), []);
  /** Phone rows: swipe right to start, left to log time. */
  const swipe = useCallback(
    (r: Row): SwipeActions => ({
      start: { label: "Start playing", name: `Start playing ${r.game.title}`, icon: StartIcon, run: () => startGame(r.game) },
      end: r.row.owned ? { label: "Log time", name: `Log time on ${r.game.title}`, icon: Plus, run: () => setLogging(r.game) } : undefined,
    }),
    [startGame],
  );

  // `?add=1` (command palette) opens the Add game dialog, then tidies the URL.
  // `?addq=` (the phone share target) also fills the search box with a title or a shared link.
  const addParam = (useSearch({ strict: false }) as RootSearch).add;
  const addqParam = (useSearch({ strict: false }) as RootSearch).addq;
  useEffect(() => {
    if (addParam === 1) {
      openAddGame({ status: "backlog", query: addqParam ?? "" });
      void navigate({ to: ".", replace: true, search: (prev: Record<string, unknown>) => ({ ...prev, add: undefined, addq: undefined }) } as never);
    }
  }, [addParam, addqParam, navigate]);

  // `?tag=` (Settings → Tags "Show in backlog") starts the list filtered by that tag, then tidies the URL.
  const tagParam = (useSearch({ strict: false }) as RootSearch).tag;
  useEffect(() => {
    if (tagParam) {
      setTagSel([tagParam]);
      void navigate({ to: ".", replace: true, search: (prev: Record<string, unknown>) => ({ ...prev, tag: undefined }) } as never);
    }
  }, [tagParam, navigate]);

  const allRows: Row[] = useMemo(() => backlog.data?.rows ?? [], [backlog.data]);
  const ownedCount = useMemo(() => allRows.filter((r) => r.row.owned).length, [allRows]);
  // The scope picks which games are the list at all, so the counts, the status bar and Export CSV all follow it.
  const rows: Row[] = useMemo(
    () => allRows.filter((r) => (own === "all" || (own === "owned" ? r.row.owned : !r.row.owned)) && matchesKind(kind, r.game.ongoing)),
    [allRows, own, kind],
  );

  // Ties share a rank, shown as "=1".
  const tied = useMemo(() => {
    const n = new Map<number, number>();
    for (const r of rows) if (r.row.pickRank != null) n.set(r.row.pickRank, (n.get(r.row.pickRank) ?? 0) + 1);
    return new Map([...n].filter(([, c]) => c > 1));
  }, [rows]);
  // Pick rank and score only show once they tell rows apart (with no priorities set, every row is "=1" with the same score).
  const showPick = useMemo(() => !uniform(rows, (r) => r.row.pickRank), [rows]);
  // The score column goes too when it says nothing the rank doesn't (each rank has its own score; the Pick tooltip still shows it).
  const showScore = useMemo(() => {
    if (uniform(rows, (r) => r.row.pickScore)) return false;
    const byRank = new Map<number | null, number | null>();
    const byScore = new Map<number | null, number | null>();
    for (const r of rows) {
      const k = r.row.pickRank ?? null;
      const v = r.row.pickScore ?? null;
      if ((byRank.has(k) && byRank.get(k) !== v) || (byScore.has(v) && byScore.get(v) !== k)) return true;
      byRank.set(k, v);
      byScore.set(v, k);
    }
    return false;
  }, [rows]);

  const needle = dq.trim().toLowerCase();
  const search = useCallback(
    (r: Row) => {
      if (!hasAnyTag(r.game, tagSel)) return false;
      return !needle || r.game.title.toLowerCase().includes(needle);
    },
    [needle, tagSel],
  );
  const tagOpts = useMemo(() => tagOptions(rows.map((r) => r.game)), [rows]);
  /** "Clear filters": everything back to showing games, so with nothing owned that means the wishlist too. */
  const clearFilters = () => {
    setQ("");
    setOwn(ownedCount ? DEFAULT_SCOPE : "all");
    setKind("all");
    setTagSel([]);
  };
  // The Tags column only appears once some game has a tag.
  const anyTags = tagOpts.length > 0;
  // And Paid once some game has a price.
  const anyPaid = useMemo(() => rows.some((r) => r.game.paidMinor !== null), [rows]);

  const buckets = settings.data?.lengthBuckets.map((b) => b.label);
  const art = density === "compact" ? 46 : 64;
  const columns: Column<Row>[] = useMemo(
    () => [
      ...(showPick
        ? [
            {
              id: "pick",
              header: "Pick",
              align: "right",
              frozen: true,
              width: 52,
              sort: (r: Row) => r.row.pickRank,
              csv: (r: Row) => r.row.pickRank,
              sortLabel: "Pick rank",
              cell: (r: Row) =>
                r.row.pickRank == null ? (
                  dash
                ) : (
                  <span title={pickTip(r, tied.get(r.row.pickRank) ?? 1, settings.data?.priorityPoints)}>
                    {tied.has(r.row.pickRank) ? "=" : ""}
                    {r.row.pickRank}
                  </span>
                ),
            } satisfies Column<Row>,
          ]
        : []),
      {
        id: "title",
        header: "Title",
        frozen: true,
        sort: (r) => r.game.title.toLowerCase(),
        csv: (r) => r.game.title,
        filter: { value: (r) => r.game.type, name: "Type", label: (v) => `${v === "DLC" ? "DLC" : "Games"}` },
        cell: (r) => (
          <div className="ttl">
            <GameArt game={r.game} w={art} />
            <span className="t" title={r.game.title}>
              {r.game.title}
            </span>
            {r.game.type === "DLC" ? <span className="mk tag">DLC</span> : null}
            {r.game.ongoing ? <OngoingBadge /> : null}
            {r.row.wishlist ? <WishlistChip /> : null}
            {r.game.playedBefore ? (
              <span className="mk" title="Played before, this would be a replay" role="img" aria-label="Played before">
                <Icon icon={AgainIcon} small />
              </span>
            ) : null}
          </div>
        ),
      },
      {
        id: "year",
        header: "Released",
        sortLabel: "Release year",
        align: "right",
        width: 84,
        hideOnPhone: true,
        sort: (r) => r.game.releaseYear,
        csv: (r) => r.game.releaseYear,
        cell: (r) =>
          r.game.releaseYear == null ? (
            dash
          ) : (
            <>
              {r.game.releaseYear} <span className="muted">{r.row.releaseAge != null ? `${r.row.releaseAge}y` : ""}</span>
            </>
          ),
      },
      {
        id: "platform",
        header: "Platform",
        width: 112,
        hideOnPhone: true,
        sort: (r) => r.game.platform ?? "",
        filter: { value: (r) => r.game.platform ?? "—", label: platformFacet },
        cell: (r) => (r.game.platform ? <PlatformLabel name={r.game.platform} /> : dash),
      },
      {
        id: "linux",
        header: "Linux",
        sortLabel: "Linux compatibility",
        width: 150,
        hideOnPhone: true,
        sort: (r) => compatRank(r.game),
        csv: (r) => [r.game.protondbTier && `ProtonDB ${r.game.protondbTier}`, r.game.deckStatus && `Steam Deck ${r.game.deckStatus}`].filter(Boolean).join("; "),
        cell: (r) => <CompatBadge game={r.game} />,
      },
      {
        id: "next",
        header: "What next",
        align: "right",
        width: 88,
        hideOnPhone: true,
        sort: (r: Row) => r.row.whatNext,
        csv: (r: Row) => r.row.whatNext,
        cell: (r: Row) => (r.row.whatNext == null ? dash : <span title={r.row.whatNextReasons.join(" · ") || undefined}>{r.row.whatNext}</span>),
      },
      {
        id: "priority",
        header: "Priority",
        width: 108,
        minWidth: 88,
        sort: (r) => PRI_ORDER.indexOf(r.game.priority ?? "Not set"),
        csv: (r) => r.game.priority ?? "",
        filter: { value: (r) => r.game.priority ?? "Not set", order: PRI_ORDER },
        cell: (r) => <PriorityTrigger game={r.game} onOpen={openPop} />,
      },
      { id: "main", header: "Main", sortLabel: "Main story hours", align: "right", width: 88, sort: (r) => known(r.game.hltbMainMin), csv: (r) => csvDur(r.game.hltbMainMin), cell: (r) => fmt(r.game.hltbMainMin) },
      { id: "full", header: "100%", sortLabel: "100% hours", align: "right", width: 88, sort: (r) => known(r.game.hltb100Min), csv: (r) => csvDur(r.game.hltb100Min), cell: (r) => fmt(r.game.hltb100Min) },
      {
        id: "ratio",
        header: "100% ÷ main",
        sortLabel: "100% to main ratio",
        align: "right",
        width: 96,
        sort: (r) => r.row.completionistRatio,
        csv: (r) => r.row.completionistRatio,
        cell: (r) => (r.row.completionistRatio == null ? dash : <span className="sub2">{formatRatio(r.row.completionistRatio)}</span>),
      },
      {
        id: "length",
        header: "Length",
        sortLabel: "Length bucket",
        width: 104,
        minWidth: 92,
        sort: (r) => (r.row.lengthBucket ? (buckets?.indexOf(r.row.lengthBucket) ?? 0) : null),
        csv: (r) => r.row.lengthBucket ?? "",
        filter: { value: (r) => r.row.lengthBucket ?? "Unknown", order: buckets, label: (v) => shortBucket(v) },
        cell: (r) => <LengthMark bucket={r.row.lengthBucket} color={bucketColor(settings.data, r.row.lengthBucket)} ongoing={r.game.ongoing} />,
      },
      ...(anyPaid ? [{ id: "paid", header: "Paid", width: 84, align: "right", hideOnPhone: true, sort: (r: Row) => moneyKey(r.game.paidMinor, r.game.paidCurrency), csv: (r: Row) => formatPaid(r.game.paidMinor, r.game.paidCurrency), cell: (r: Row) => formatPaid(r.game.paidMinor, r.game.paidCurrency) || dash } satisfies Column<Row>] : []),
      ...(anyTags ? [{ id: "tags", header: "Tags", width: 190, hideOnPhone: true, csv: (r: Row) => r.game.tags.join("; "), cell: (r: Row) => <TagChips tags={r.game.tags} /> } satisfies Column<Row>] : []),
      ...(showScore
        ? [{ id: "score", header: "Pick score", align: "right", width: 90, sort: (r: Row) => r.row.pickScore, csv: (r: Row) => r.row.pickScore, cell: (r: Row) => (r.row.pickScore == null ? dash : r.row.pickScore) } satisfies Column<Row>]
        : []),
      {
        id: "actions",
        header: "",
        width: 76,
        cell: (r) => (
          <span className="row-acts">
            <button type="button" className="ibtn2 row-play" aria-label={`Start playing ${r.game.title}`} title="Start playing (P)" onClick={() => startGame(r.game)}>
              <Icon icon={StartIcon} />
            </button>
            <KebabTrigger game={r.game} onOpen={openPop} />
          </span>
        ),
      },
    ],
    [tied, buckets, settings.data, anyTags, anyPaid, showPick, showScore, art, openPop, startGame],
  );

  const onOpenRow = useCallback((r: Row) => openGame(r.game.id), [openGame]);
  /** Gallery card: length bucket stripe, then main story hours and priority. */
  const gallery = useMemo<GalleryConfig<Row>>(
    () => ({
      art: (r) => r.game,
      title: (r) => r.game.title,
      badges: (r) => (
        <>
          {r.game.type === "DLC" ? <span className="mk tag">DLC</span> : null}
          {r.game.ongoing ? <OngoingBadge /> : null}
          {r.row.wishlist ? <WishlistChip /> : null}
        </>
      ),
      accent: (r) => bucketColor(settings.data, r.row.lengthBucket),
      accentLabel: (r) => (r.row.lengthBucket ? `Length: ${r.row.lengthBucket}` : undefined),
      facts: (r) => (
        <>
          <span>{known(r.game.hltbMainMin) != null ? `${formatDuration(r.game.hltbMainMin!)} main` : "No length yet"}</span>
          <PriorityLabel priority={r.game.priority} />
        </>
      ),
      actions: (r) => <KebabTrigger game={r.game} onOpen={openPop} />,
      className: (r) => (r.row.wishlist ? "wish" : undefined),
    }),
    [settings.data, openPop],
  );
  const rowClassName = useCallback((r: Row) => (r.row.wishlist ? "wish" : undefined), []);
  /** Phone card row: art, title, the key facts and the actions. */
  const card = useCallback(
    (r: Row, open: (row: Row) => void) => (
      <>
        <GameArt game={r.game} w={64} />
        <button type="button" className="bc-t" onClick={() => open(r)}>
          {r.game.title}
        </button>
        <KebabTrigger game={r.game} onOpen={openPop} />
        <div className="bc-facts">
          <PriorityTrigger game={r.game} onOpen={openPop} />
          <LengthMark bucket={r.row.lengthBucket} color={bucketColor(settings.data, r.row.lengthBucket)} ongoing={r.game.ongoing} />
          {known(r.game.hltbMainMin) != null ? <span>{formatDuration(r.game.hltbMainMin!)}</span> : null}
          {r.game.platform ? <PlatformLabel name={r.game.platform} /> : null}
          {r.game.type === "DLC" ? <span className="mk tag">DLC</span> : null}
          {r.game.ongoing ? <OngoingBadge /> : null}
          {r.row.wishlist ? <WishlistChip /> : null}
        </div>
      </>
    ),
    [openPop, settings.data],
  );

  /** What each owned/wishlist, kind and tag choice would show: the search, column filters and other choices apply, never its own. */
  const choiceCounts = (colFilters: Record<string, string[]>): Choices => {
    const found = applyFilters(needle ? allRows.filter((r) => r.game.title.toLowerCase().includes(needle)) : allRows, columns, colFilters);
    const inScope = (r: Row) => own === "all" || (own === "owned" ? r.row.owned : !r.row.owned);
    const tagged = found.filter((r) => hasAnyTag(r.game, tagSel));
    const forOwn = tagged.filter((r) => matchesKind(kind, r.game.ongoing));
    const forKind = tagged.filter(inScope);
    const owned = forOwn.filter((r) => r.row.owned).length;
    return {
      own: { all: forOwn.length, owned, wishlist: forOwn.length - owned },
      kind: Object.fromEntries(KINDS.map(([k]) => [k, forKind.filter((r) => matchesKind(k, r.game.ongoing)).length])) as Record<Kind, number>,
      tags: recount(tagOpts, found.filter((r) => inScope(r) && matchesKind(kind, r.game.ongoing)).map((r) => r.game)),
    };
  };

  if (backlog.isError) return <ErrorState error={backlog.error} retry={() => void backlog.refetch()} />;

  const loading = backlog.isLoading;
  const total = rows.length;
  // No games at all: nothing to filter, sort, select or add up, so just the title, search and Add game.
  if (!loading && allRows.length === 0)
    return (
      <>
        <div className="bl-bar bl-bare">
          <h1>Backlog</h1>
          <div className="bl-filters">
            <SearchBox q={q} setQ={setQ} />
          </div>
          <div className="bl-end">
            <button type="button" className="btn primary" onClick={() => openAddGame({ status: "backlog" })}>
              <Icon icon={Plus} />
              Add game
            </button>
          </div>
        </div>
        <div className="pn">
          <EmptyState art={<EmptyArt name="backlog" />} title="Your backlog is empty" action={<button className="btn primary" onClick={() => openAddGame({ status: "backlog" })}>Add your first game</button>}>
            Add the games you want to play. They get a pick rank once you've set a priority.
          </EmptyState>
        </div>
      </>
    );
  /** Up next and the forecast: above the table, under the shelf. */
  const extras = (
    <>
      <UpNext rows={rows} onStart={startGame} onOpen={(g) => openGame(g.id)} />
      <Forecast rows={allRows} onStart={startGame} onOpen={(g) => openGame(g.id)} />
    </>
  );
  return (
    <>
      <div
        className={shelf ? "bl-table hh-bl" : "bl-table"}
        onKeyDown={(e) => {
          // P starts the keyboard row (the highlighted one) playing.
          if (e.key.toLowerCase() !== "p" || e.metaKey || e.ctrlKey || e.altKey) return;
          if ((e.target as HTMLElement).closest("input, select, textarea, button, a, dialog, [contenteditable], [role=separator]")) return;
          const id = Number(e.currentTarget.querySelector<HTMLElement>("tbody tr.is-kb")?.dataset.id);
          const hit = rows.find((r) => r.game.id === id);
          if (hit) {
            e.preventDefault();
            startGame(hit.game);
          }
        }}
      >
        <DataTable<Row>
          rows={rows}
          columns={columns}
          getId={getRowId}
          gameId={getRowId}
          label="Backlog table"
          tableId="backlog"
          defaultHidden={lamp ? LAMP_HIDDEN : undefined}
          selectable
          density={density}
          virtual={density === "compact" ? { row: 36, head: 34 } : { row: 48, head: 40 }}
          fill
          minWidth={phone ? 900 : lamp ? 760 : 1000}
          initialSort={{ id: "pick", desc: false }}
          onOpen={onOpenRow}
          search={search}
          card={card}
          swipe={swipe}
          view={shownView}
          gallery={gallery}
          rowClassName={rowClassName}
          barEnd={phone ? viewSwitch : null}
          loading={loading}
          skeletonRows={Math.min(counts.data?.backlog ?? 24, 24)}
          skeletonArt={art}
          onClear={clearFilters}
          custom={
            shelf
              ? (ctx) => (
                  <Suspense fallback={<Skel h={280} />}>
                    <Shelf
                      rows={ctx.rows}
                      loading={loading}
                      games={(n) => (n === total ? `${pluralize(n, own === "wishlist" ? "wishlist game" : "game")}${own === "owned" ? " owned" : ""}` : `${n} of ${total} games`)}
                      sort={ctx.sort}
                      setSort={ctx.setSort}
                      sortOptions={columns.filter((c) => c.sort).map((c) => ({ id: c.id, label: c.sortLabel ?? c.header, defaultDesc: c.align === "right" }))}
                      empty={ctx.noMatches}
                      switcher={viewSwitch}
                      introSlot={introSlot}
                      sortSlot={sortSlot}
                      onOpen={openGame}
                      onStart={startGame}
                      openPop={openPop}
                      swipe={phone ? swipe : undefined}
                    />
                  </Suspense>
                )
              : undefined
          }
          toolbar={(ctx) => (
            <Toolbar
              ctx={ctx}
              phone={phone}
              total={total}
              choices={loading ? undefined : choiceCounts(ctx.filters)}
              onClear={clearFilters}
              q={q}
              setQ={setQ}
              own={own}
              setOwn={setOwn}
              kind={kind}
              setKind={setKind}
              tagOpts={tagOpts}
              tagSel={tagSel}
              setTagSel={setTagSel}
              density={density}
              setDensity={setDensity}
              view={view}
              viewSwitch={viewSwitch}
              shelf={shelf}
              intro={shelf ? <div ref={setIntroSlot} className="hh-bl-intro" /> : null}
              order={shelf ? <div ref={setSortSlot} className="hh-bl-sort" /> : null}
              saved={saved}
              onAdd={() => openAddGame({ status: "backlog" })}
              onSheet={() => setSheet(true)}
              loading={loading}
              below={
                <>
                  <OngoingSuggestions />
                  {shelf ? null : extras}
                </>
              }
            />
          )}
          after={(ctx) => (
            <>
              {lamp && !phone && backlog.data ? (
                <Suspense fallback={null}>
                  <LampSleeve rows={ctx.rows} today={backlog.data.today} onStart={startGame} onOpen={openGame} />
                </Suspense>
              ) : null}
              {shelf ? extras : null}
              {ctx.selected.length ? <BulkBar selected={ctx.selected} onClear={ctx.clearSelection} onStart={startGame} /> : null}
              <FilterSheet open={sheet} onClose={() => setSheet(false)} ctx={ctx} choices={sheet && !loading ? choiceCounts(ctx.filters) : undefined} onClear={clearFilters} q={q} setQ={setQ} own={own} setOwn={setOwn} kind={kind} setKind={setKind} tagOpts={tagOpts} tagSel={tagSel} setTagSel={setTagSel} />
            </>
          )}
          status={(ctx) => <Status ctx={ctx} total={total} />}
        />
      </div>
      <RowMenus pop={pop} open={popOpen} onClose={closePop} onStart={startGame} onEdit={openGame} onLog={setLogging} onFinish={phone ? setFinishing : undefined} />
      {logging ? <StartAndLogDialog game={logging} onClose={() => setLogging(null)} /> : null}
      {finishing ? <MarkCompleteDialog game={finishing} today={backlog.data?.today ?? new Date().toLocaleDateString("sv")} onClose={() => setFinishing(null)} /> : null}
      {starting ? <StartPlayingDialog game={starting} onClose={() => setStarting(null)} /> : null}
    </>
  );
}

function SearchBox({ q, setQ, className = "" }: { q: string; setQ: (v: string) => void; className?: string }) {
  return (
    <div className={`bl-search ${className}`}>
      <Icon icon={Search} />
      <input className="inp" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search titles" aria-label="Search backlog titles" autoComplete="off" data-filter-search />
    </div>
  );
}

function OwnSeg({ own, setOwn, counts, className = "" }: { own: Own; setOwn: (o: Own) => void; counts?: Record<Own, number>; className?: string }) {
  const opts: [Own, string][] = [
    ["owned", "Owned"],
    ["all", "All"],
    ["wishlist", "Wishlist only"],
  ];
  return (
    <div className={`seg-ctl lg own-seg ${className}`} role="group" aria-label="Show owned or wishlist games">
      {opts.map(([k, l]) => (
        <button key={k} type="button" data-k={k} className={counts?.[k] === 0 ? "is-zero" : undefined} aria-pressed={own === k} onClick={() => setOwn(k)}>
          {l}
          {counts ? <span className="sc">{counts[k]}</span> : null}
        </button>
      ))}
    </div>
  );
}

function DensityToggle({ density, setDensity }: { density: Density; setDensity: (d: Density) => void }) {
  return (
    <div className="seg-ctl dens" role="group" aria-label="Row density">
      <button type="button" aria-pressed={density === "comfortable"} aria-label="Comfortable rows" title="Comfortable rows" onClick={() => setDensity("comfortable")}>
        <Icon icon={StretchHorizontal} />
      </button>
      <button type="button" aria-pressed={density === "compact"} aria-label="Compact rows" title="Compact rows" onClick={() => setDensity("compact")}>
        <Icon icon={AlignJustify} />
      </button>
    </div>
  );
}

/** Title and the one-row filter bar: search, owned / wishlist with counts, tags, active filter chips, then the count, density and Add game. */
function Toolbar({
  ctx,
  phone,
  total,
  choices,
  onClear,
  q,
  setQ,
  own,
  setOwn,
  kind,
  setKind,
  tagOpts,
  tagSel,
  setTagSel,
  density,
  setDensity,
  view,
  viewSwitch,
  shelf,
  intro,
  order,
  saved,
  onAdd,
  onSheet,
  loading,
  below,
}: {
  ctx: TableContext<Row>;
  phone: boolean;
  total: number;
  /** Undefined while loading. */
  choices?: Choices;
  onClear: () => void;
  q: string;
  setQ: (v: string) => void;
  own: Own;
  setOwn: (o: Own) => void;
  kind: Kind;
  setKind: (k: Kind) => void;
  tagOpts: { name: string; count: number }[];
  tagSel: string[];
  setTagSel: (v: string[]) => void;
  density: Density;
  setDensity: (d: Density) => void;
  view: ViewMode;
  viewSwitch: ReactNode;
  /** Handheld's shelf is showing, so the column chooser, row density and header filters aren't there. */
  shelf: boolean;
  /** The shelf's own places: under the title, and beside the other controls. */
  intro: ReactNode;
  order: ReactNode;
  saved: ReturnType<typeof useSavedViews>;
  onAdd: () => void;
  onSheet: () => void;
  loading: boolean;
  /** What sits between the title's controls and the list. */
  below?: ReactNode;
}) {
  const current = (): ViewState => ({ q, own, kind, tags: tagSel, filters: Object.fromEntries(Object.entries(ctx.filters).filter(([, v]) => v.length)), sort: ctx.sort ?? null });
  const show = (v: ViewState) => {
    setQ(v.q);
    setOwn(v.own);
    setKind(v.kind ?? "all");
    setTagSel(v.tags);
    ctx.clearFilters();
    for (const [id, vals] of Object.entries(v.filters)) ctx.setFilter(id, vals);
    ctx.setSort(v.sort ?? undefined);
  };
  // The saved view that is on, and what the table showed without it. Changing a filter by hand turns it off.
  const [applied, setApplied] = useState<{ id: string; key: string; before: ViewState } | null>(null);
  if (applied && applied.key !== viewKey(current())) setApplied(null);
  const applyView = (v: SavedView) => {
    setApplied({ id: v.id, key: viewKey(v), before: applied?.before ?? current() });
    show(v);
  };
  const toggleView = (v: SavedView) => {
    if (applied?.id !== v.id) return applyView(v);
    show(applied.before);
    setApplied(null);
  };
  const filterCount = (ctx.chips ? 1 : 0) + (q.trim() ? 1 : 0) + (own !== DEFAULT_SCOPE ? 1 : 0) + (kind !== "all" ? 1 : 0) + (tagSel.length ? 1 : 0);
  const anyFilter = filterCount > 0;
  const clearAll = () => {
    onClear();
    ctx.clearFilters();
  };
  return (
    <>
    <div className="bl-bar">
      <h1>Backlog</h1>
      {intro}
      {phone ? (
        <div className="bl-end">
          <button type="button" className="btn bl-fbtn" onClick={onSheet}>
            <Icon icon={SlidersHorizontal} />
            Filters{filterCount ? ` (${filterCount})` : ""}
          </button>
          <button type="button" className="btn primary" onClick={onAdd}>
            <Icon icon={Plus} />
            Add game
          </button>
        </div>
      ) : (
        <>
          <div className="bl-filters">
            <SearchBox q={q} setQ={setQ} />
            <OwnSeg own={own} setOwn={setOwn} counts={choices?.own} />
            <KindSeg kind={kind} setKind={setKind} counts={choices?.kind} />
            <TagFilter options={choices?.tags ?? tagOpts} selected={tagSel} onChange={setTagSel} />
            {ctx.chips}
            {anyFilter ? (
              <button type="button" className="btn ghost sm" onClick={clearAll}>
                Clear all
              </button>
            ) : null}
          </div>
          {order}
          <div className="bl-end">
            <span className="bl-count" aria-live="polite">
              {loading ? "" : ctx.rows.length === total ? pluralize(total, "game") : `${ctx.rows.length} of ${total}`}
            </span>
            <SavedViewsButton
              views={saved.views}
              commit={saved.commit}
              current={current}
              onApply={applyView}
            />
            {ctx.tableTools}
            {shelf ? (
              <button type="button" className="btn" aria-haspopup="dialog" onClick={onSheet}>
                <Icon icon={SlidersHorizontal} />
                Filters{ctx.filtersActive ? " (on)" : ""}
              </button>
            ) : null}
            {view === "table" && !shelf ? <DensityToggle density={density} setDensity={setDensity} /> : null}
            {viewSwitch}
            <button type="button" className="btn primary" onClick={onAdd}>
              <Icon icon={Plus} />
              Add game
            </button>
          </div>
        </>
      )}
      {phone && ctx.chips ? <div className="bl-chips">{ctx.chips}</div> : null}
    </div>
    <SavedViewChips views={saved.views} on={applied?.id ?? null} onToggle={toggleView} />
    {phone ? order : null}
    {below}
    </>
  );
}

function Status({ ctx, total }: { ctx: TableContext<Row>; total: number }) {
  const set = ctx.selected.length ? ctx.selected : ctx.rows;
  // Ongoing games never finish, so their lengths stay out of the sums.
  const sum = (f: (g: ViewGame) => number | null) => set.reduce((a, r) => a + (r.game.ongoing ? 0 : (f(r.game) ?? 0)), 0);
  const n = ctx.rows.length;
  return (
    <>
      <span>
        <b>{n === total ? n : `${n} of ${total}`}</b> rows
      </span>
      {ctx.selected.length ? (
        <span>
          <i className="sw" aria-hidden="true" />
          <b>{ctx.selected.length}</b> selected
        </span>
      ) : null}
      <span>
        {ctx.selected.length ? "Sum of main" : "Main of all shown"} <b>{formatDuration(sum((g) => g.hltbMainMin))}</b>
      </span>
      <span>
        {ctx.selected.length ? "Sum of 100%" : "100% of all shown"} <b>{formatDuration(sum((g) => g.hltb100Min))}</b>
      </span>
      {ctx.selected.length ? null : <span className="muted opt-s">Select rows to sum them</span>}
      <span className="keys">
        <Kbd>↑</Kbd>
        <Kbd>↓</Kbd> move <Kbd>x</Kbd> select <Kbd>Enter</Kbd> open <Kbd>Esc</Kbd> clear
      </span>
    </>
  );
}


/** Phone filters: search, ownership and every column facet in one bottom sheet. */
function FilterSheet({
  open,
  onClose,
  ctx,
  choices,
  onClear,
  q,
  setQ,
  own,
  setOwn,
  kind,
  setKind,
  tagOpts,
  tagSel,
  setTagSel,
}: {
  open: boolean;
  onClose: () => void;
  ctx: TableContext<Row>;
  choices?: Choices;
  onClear: () => void;
  q: string;
  setQ: (q: string) => void;
  own: Own;
  setOwn: (o: Own) => void;
  kind: Kind;
  setKind: (k: Kind) => void;
  tagOpts: { name: string; count: number }[];
  tagSel: string[];
  setTagSel: (v: string[]) => void;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Filters"
      footer={
        <>
          <button
            type="button"
            className="btn"
            onClick={() => {
              onClear();
              ctx.clearFilters();
            }}
          >
            Reset
          </button>
          <button type="button" className="btn primary" onClick={onClose}>
            Show {ctx.rows.length} {ctx.rows.length === 1 ? "game" : "games"}
          </button>
        </>
      }
    >
      <div className="form-grid">
        <SearchBox q={q} setQ={setQ} className="span2" />
        <OwnSeg own={own} setOwn={setOwn} counts={choices?.own} className="span2" />
        <KindSeg kind={kind} setKind={setKind} counts={choices?.kind} className="span2" />
      </div>
      <TagFilterGroup options={choices?.tags ?? tagOpts} selected={tagSel} onChange={setTagSel} />
      {ctx.facets.map((f) => {
        const on = ctx.filters[f.id] ?? [];
        return (
          <fieldset key={f.id} className="fs-group">
            <legend>{f.name}</legend>
            <div className="fs-opts">
              {f.options.map(([v, n]) => (
                <label key={v} className={`fs-opt${on.includes(v) ? " on" : ""}${n === 0 ? " is-zero" : ""}`}>
                  <input
                    type="checkbox"
                    checked={on.includes(v)}
                    onChange={(e) => ctx.setFilter(f.id, e.target.checked ? [...on, v] : on.filter((x) => x !== v))}
                  />
                  {f.label ? f.label(v) : v}
                  <span className="ct2">{n}</span>
                </label>
              ))}
            </div>
          </fieldset>
        );
      })}
    </Dialog>
  );
}

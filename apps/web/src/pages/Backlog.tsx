import { LibraryBig, Plus, Search, SlidersHorizontal, X } from "lucide-react";
import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { usePhone } from "../lib/use-media.ts";
import { useStyle } from "../lib/theme.ts";
import { useOwnView } from "../components/looks/handheld/useOwnView.ts";
import { pickTip } from "../lib/pickTip.ts";
import { formatDuration, formatPaid, formatRatio, nextPlaces, nextReason, pluralize } from "@gt/core";
import { moneyKey } from "../components/price/moneyKey.ts";
import { Dialog } from "../components/Dialog.tsx";
import { DataTable, type Column, type TableContext } from "../components/DataTable.tsx";
import { useViewPref, ViewSwitcher, WishlistChip, type GalleryConfig, type ViewMode } from "../components/views/index.ts";
import { StartPlayingDialog } from "../components/actions/StartPlayingDialog.tsx";
import { StartAndLogDialog } from "../components/actions/StartAndLogDialog.tsx";
import { MarkCompleteDialog } from "../components/actions/MarkCompleteDialog.tsx";
import type { SwipeActions } from "../components/rows/useSwipe.tsx";
import { openAddGame } from "../components/editor/store.ts";
import { SavedViewChips, SavedViewDialogs, useSavedViews, viewKey, type SavedView, type SavedViewDialog, type ViewState } from "../components/backlog/SavedViews.tsx";
import { Forecast, ForecastLine, useForecastOpen } from "../components/backlog/Forecast.tsx";
import { BacklogFilters, type Choices, type FilterProps, type Own } from "../components/backlog/Filters.tsx";
import { ViewMenu, type Density } from "../components/backlog/ViewMenu.tsx";
import { BulkBar } from "../components/backlog/BulkBar.tsx";
import { KebabTrigger, PriorityTrigger, RowMenus, type OpenRowPop, type Row, type RowPop } from "../components/backlog/cells.tsx";
import { OngoingBadge, OngoingSuggestions } from "../components/backlog/OngoingBits.tsx";
import { KINDS, matchesKind, useKindPref, type Kind } from "../lib/ongoing.ts";
import { COMPAT_ORDER, CompatBadge, compatFacets, compatRank } from "../components/CompatBadge.tsx";
import { TagChips } from "../components/tags/TagChips.tsx";
import { hasAnyTag, recount, tagOptions } from "../components/tags/helpers.ts";
import { applyFilters } from "../components/table/facets.ts";
import { hideAlso } from "../components/table/columnPrefs.ts";
import { PriorityLabel, bucketColor, shortBucket } from "../components/backlog/shared.tsx";
import { EmptyState, ErrorState, GameArt, Icon, Kbd, Skel } from "../components/ui.tsx";
import { useBacklog, useCounts, useSettings } from "../lib/queries.ts";
import type { ViewGame } from "../lib/types.ts";
import { useOpenGame, type RootSearch } from "../router.tsx";
import "../styles/backlog.css";
import { PlatformLabel, platformFacet } from "../components/platforms/PlatformIcon.tsx";
import { AgainIcon, StartIcon } from "../components/icons/OwnIcon.tsx";
import { EmptyArt } from "../components/icons/EmptyArt.tsx";

// Lamplight's side preview, loaded only in that look.
const LampSleeve = lazy(() => import("../components/looks/lamplight/Sleeve.tsx"));
// The Handheld look's own view of the backlog, loaded only when it is on.
const Shelf = lazy(() => import("../components/looks/handheld/Shelf.tsx"));

/** Columns that are off until you turn them on (Choose columns, in the View menu). */
const HIDDEN = ["pick", "year", "next", "priority", "ratio", "length", "paid", "tags", "score"];
// Lamplight's preview takes room beside the table, so there the Linux rating and 100% time start off too.
const LAMP_HIDDEN = [...HIDDEN, "linux", "full"];
const PRI_ORDER = ["High", "Medium", "Low", "Not set"];
const DENSITY_KEY = "gt.backlog.density";
const SCOPE_KEY = "gt.backlog.scope";
const COLUMNS_KEY = "gt.backlog.columns";
const COLUMNS_SEEN = "gt.backlog.columns.next";
/** A view saved today that sorts by Pick rank: plain "pick" ascending in an old view was the default order then. */
const PICK_SORT = "pick-rank";

/** What the list starts with: games you own. A stored "Wishlist only" from before falls back to it too. */
function readScope(): Own {
  try {
    return localStorage.getItem(SCOPE_KEY) === "all" ? "all" : "owned";
  } catch {
    return "owned";
  }
}

/** Once: Pick and Pick score start off now, also for people who had chosen their columns. Turning them on again sticks. */
function hidePickOnce() {
  try {
    if (localStorage.getItem(COLUMNS_SEEN)) return;
    const next = hideAlso(localStorage.getItem(COLUMNS_KEY), ["pick", "score"]);
    if (next) localStorage.setItem(COLUMNS_KEY, next);
    localStorage.setItem(COLUMNS_SEEN, "1");
  } catch {
    /* private mode: nothing was stored, so nothing to change */
  }
}

/** A saved view in today's terms: "Wishlist only" is gone (All has those games), and Pick order is no longer the default. */
function fromSaved(v: SavedView): SavedView {
  const sort = v.sort?.id === "pick" && !v.sort.desc ? null : v.sort?.id === PICK_SORT ? { id: "pick", desc: v.sort.desc } : v.sort;
  return { ...v, own: v.own === "wishlist" ? "all" : v.own, sort };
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

/**
 * The line under a title: the priority (a button that changes it) and what else puts the game where it is in the order.
 * With the Priority column showing, CSS leaves the priority word out here.
 */
function WhyLine({ r, onOpen, children }: { r: Row; onOpen: OpenRowPop; children?: ReactNode }) {
  const reason = nextReason({ reasons: r.row.whatNextReasons }, { priority: false });
  return (
    <div className="bx-why">
      <span className="why-pri">
        <PriorityTrigger game={r.game} onOpen={onOpen} long />
        {reason ? ", " : ""}
      </span>
      {reason ? <span className="bx-r">{reason.charAt(0).toLowerCase() + reason.slice(1)}</span> : null}
      {children}
    </div>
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
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [forecastOpen, setForecastOpen] = useForecastOpen();
  const forecastBtn = useRef<HTMLButtonElement>(null);
  // Before the table reads its stored columns.
  useState(hidePickOnce);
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
  const scoped: Row[] = useMemo(() => allRows.filter((r) => (own === "all" || r.row.owned) && matchesKind(kind, r.game.ongoing)), [allRows, own, kind]);
  // Each game's place in the one "Next" order, and the rows in that order. Ongoing games have no place and come last.
  const places = useMemo(() => nextPlaces(scoped.map((r) => ({ id: r.game.id, title: r.game.title, score: r.row.whatNext }))), [scoped]);
  const rows: Row[] = useMemo(
    () => [...scoped].sort((a, b) => (places.get(a.game.id) ?? Infinity) - (places.get(b.game.id) ?? Infinity) || a.game.title.localeCompare(b.game.title)),
    [scoped, places],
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
    setOwn(ownedCount ? "owned" : "all");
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
      {
        id: "place",
        header: "Next",
        align: "right",
        frozen: true,
        width: 56,
        sort: (r: Row) => places.get(r.game.id) ?? null,
        csv: (r: Row) => places.get(r.game.id) ?? null,
        cell: (r: Row) => places.get(r.game.id) ?? dash,
      },
      {
        id: "title",
        header: "Game",
        csvHeader: "Title",
        sortLabel: "Title",
        frozen: true,
        sort: (r) => r.game.title.toLowerCase(),
        csv: (r) => r.game.title,
        filter: { value: (r) => r.game.type, name: "Type", label: (v) => `${v === "DLC" ? "DLC" : "Games"}` },
        cell: (r) => (
          <div className="ttl">
            <GameArt game={r.game} w={art} />
            <div className="bx-tx">
              <div className="bx-nm">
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
              <WhyLine r={r} onOpen={openPop} />
            </div>
          </div>
        ),
      },
      ...(showPick
        ? [
            {
              id: "pick",
              header: "Pick",
              align: "right",
              width: 64,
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
        filter: { value: (r) => compatFacets(r.game), order: COMPAT_ORDER },
        cell: (r) => <CompatBadge game={r.game} />,
      },
      {
        id: "next",
        header: "What next score",
        align: "right",
        width: 128,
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
    [places, tied, buckets, settings.data, anyTags, anyPaid, showPick, showScore, art, openPop, startGame],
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
  /** Phone card row: place, title with its reason, main story time, play and the menu. */
  const card = useCallback(
    (r: Row, open: (row: Row) => void) => (
      <>
        <span className="bx-place">
          {places.has(r.game.id) ? <span className="sr-only">Next </span> : null}
          {places.get(r.game.id) ?? dash}
        </span>
        <div className="bx-card">
          <button type="button" className="bc-t" onClick={() => open(r)}>
            {r.game.title}
          </button>
          <WhyLine r={r} onOpen={openPop}>
            {r.game.platform ? (
              <span className="bx-plat">
                <PlatformLabel name={r.game.platform} />
              </span>
            ) : null}
            {r.game.type === "DLC" ? <span className="mk tag">DLC</span> : null}
            {r.game.ongoing ? <OngoingBadge /> : null}
            {r.row.wishlist ? <WishlistChip /> : null}
          </WhyLine>
        </div>
        <span className="bx-main">{fmt(r.game.hltbMainMin)}</span>
        <span className="bx-acts">
          <button type="button" className="ibtn2 row-play" aria-label={`Start playing ${r.game.title}`} title="Start playing" onClick={() => startGame(r.game)}>
            <Icon icon={StartIcon} />
          </button>
          <KebabTrigger game={r.game} onOpen={openPop} />
        </span>
      </>
    ),
    [openPop, places, startGame],
  );

  /** What each owned/all, kind and tag choice would show: the search, column filters and other choices apply, never its own. */
  const choiceCounts = (colFilters: Record<string, string[]>): Choices => {
    const found = applyFilters(needle ? allRows.filter((r) => r.game.title.toLowerCase().includes(needle)) : allRows, columns, colFilters);
    const inScope = (r: Row) => own === "all" || r.row.owned;
    const tagged = found.filter((r) => hasAnyTag(r.game, tagSel));
    const forOwn = tagged.filter((r) => matchesKind(kind, r.game.ongoing));
    const forKind = tagged.filter(inScope);
    return {
      own: { all: forOwn.length, owned: forOwn.filter((r) => r.row.owned).length },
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
  const filterProps = (ctx: TableContext<Row>, shown: boolean): FilterProps => ({
    ctx,
    choices: shown && !loading ? choiceCounts(ctx.filters) : undefined,
    own,
    setOwn,
    kind,
    setKind,
    tagOpts,
    tagSel,
    setTagSel,
  });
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
          defaultHidden={lamp ? LAMP_HIDDEN : HIDDEN}
          selectable
          selectMode
          density={density}
          virtual={density === "compact" ? { row: 36, head: 34 } : { row: 48, head: 40 }}
          fill
          minWidth={phone ? 900 : 760}
          onOpen={onOpenRow}
          search={search}
          card={card}
          swipe={swipe}
          view={shownView}
          gallery={gallery}
          rowClassName={rowClassName}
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
                      games={(n) => (n === total ? `${pluralize(n, "game")}${own === "owned" ? " owned" : ""}` : `${n} of ${total} games`)}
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
              {...filterProps(ctx, filtersOpen && !phone)}
              phone={phone}
              total={total}
              defaultOwn={ownedCount ? "owned" : "all"}
              onClear={clearFilters}
              q={q}
              setQ={setQ}
              filtersOpen={filtersOpen}
              setFiltersOpen={setFiltersOpen}
              onSheet={() => setSheet(true)}
              density={density}
              setDensity={setDensity}
              defaultHidden={lamp ? LAMP_HIDDEN : HIDDEN}
              viewSwitch={viewSwitch}
              shelf={shelf}
              intro={shelf ? <div ref={setIntroSlot} className="hh-bl-intro" /> : null}
              order={shelf ? <div ref={setSortSlot} className="hh-bl-sort" /> : null}
              saved={saved}
              onAdd={() => openAddGame({ status: "backlog" })}
              loading={loading}
              forecast={
                <ForecastLine rows={allRows} open={forecastOpen} onToggle={() => setForecastOpen(!forecastOpen)} ref={forecastBtn} />
              }
              panel={
                forecastOpen ? (
                  <Forecast
                    rows={allRows}
                    onStart={startGame}
                    onOpen={(g) => openGame(g.id)}
                    onClose={() => {
                      setForecastOpen(false);
                      forecastBtn.current?.focus({ preventScroll: true });
                    }}
                  />
                ) : null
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
              {ctx.selected.length ? <BulkBar selected={ctx.selected} onClear={ctx.clearSelection} onStart={startGame} /> : null}
              {phone ? <FilterSheet open={sheet} onClose={() => setSheet(false)} onClear={clearFilters} {...filterProps(ctx, sheet)} /> : null}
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

/** One removable "Label: value" chip for a filter the bar itself doesn't show. */
function Chip({ label, value, onRemove }: { label: string; value: string; onRemove: () => void }) {
  return (
    <span className="fchip">
      {label}: <b>{value}</b>
      <button type="button" aria-label={`Remove ${label} filter`} onClick={onRemove}>
        <Icon icon={X} size={13} />
      </button>
    </span>
  );
}

/** The page's head (title, count, forecast, Add game), the one bar (search, Filters, View, saved views) and what they open. */
function Toolbar({
  ctx,
  choices,
  phone,
  total,
  defaultOwn,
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
  filtersOpen,
  setFiltersOpen,
  onSheet,
  density,
  setDensity,
  defaultHidden,
  viewSwitch,
  shelf,
  intro,
  order,
  saved,
  onAdd,
  loading,
  forecast,
  panel,
}: FilterProps & {
  phone: boolean;
  total: number;
  defaultOwn: Own;
  onClear: () => void;
  q: string;
  setQ: (v: string) => void;
  filtersOpen: boolean;
  setFiltersOpen: (open: boolean) => void;
  onSheet: () => void;
  density: Density;
  setDensity: (d: Density) => void;
  defaultHidden: string[];
  viewSwitch: ReactNode;
  /** Handheld's shelf is showing: no columns, row height or selecting there. */
  shelf: boolean;
  /** The shelf's own places: its sentence under the title, its order buttons under the bar. */
  intro: ReactNode;
  order: ReactNode;
  saved: ReturnType<typeof useSavedViews>;
  onAdd: () => void;
  loading: boolean;
  forecast: ReactNode;
  panel: ReactNode;
}) {
  const current = (): ViewState => {
    const sort = ctx.sort ? (ctx.sort.id === "pick" ? { ...ctx.sort, id: PICK_SORT } : ctx.sort) : null;
    return { q, own, kind, tags: tagSel, filters: Object.fromEntries(Object.entries(ctx.filters).filter(([, v]) => v.length)), sort };
  };
  const show = (v: ViewState) => {
    const shown = fromSaved({ ...v, id: "", name: "" });
    setQ(shown.q);
    setOwn(shown.own as Own);
    setKind(shown.kind ?? "all");
    setTagSel(shown.tags);
    ctx.clearFilters();
    for (const [id, vals] of Object.entries(shown.filters)) ctx.setFilter(id, vals);
    ctx.setSort(shown.sort ?? undefined);
  };
  // The saved view that is on, and what the table showed without it. Changing a filter by hand turns it off.
  const [applied, setApplied] = useState<{ id: string; key: string; before: ViewState } | null>(null);
  if (applied && applied.key !== viewKey(current())) setApplied(null);
  const toggleView = (v: SavedView) => {
    if (applied?.id !== v.id) {
      setApplied({ id: v.id, key: viewKey(fromSaved(v)), before: applied?.before ?? current() });
      show(v);
      return;
    }
    show(applied.before);
    setApplied(null);
  };
  const [dialog, setDialog] = useState<SavedViewDialog>(null);
  const filterCount = (own !== defaultOwn ? 1 : 0) + (kind !== "all" ? 1 : 0) + (tagSel.length ? 1 : 0) + Object.values(ctx.filters).filter((v) => v.length).length;
  const anyFilter = filterCount > 0 || q.trim() !== "";
  const clearAll = () => {
    onClear();
    ctx.clearFilters();
  };
  const filtersBtn = useRef<HTMLButtonElement>(null);
  const closeFilters = () => {
    setFiltersOpen(false);
    filtersBtn.current?.focus({ preventScroll: true });
  };
  const chips = <SavedViewChips views={saved.views} on={applied?.id ?? null} onToggle={toggleView} />;
  return (
    <>
      <div className="bx-head">
        <h1>Backlog</h1>
        <div className="bx-sub">
          <span className="bl-count" aria-live="polite">
            {loading ? "" : ctx.rows.length === total ? pluralize(total, "game") : `${ctx.rows.length} of ${total} games`}
          </span>
          {forecast}
        </div>
        {intro}
        {phone ? null : (
          <button type="button" className="btn primary bx-add" onClick={onAdd}>
            <Icon icon={Plus} />
            Add game
          </button>
        )}
      </div>
      {panel}
      <div className="bl-bar bx-bar">
        <SearchBox q={q} setQ={setQ} />
        <button
          ref={filtersBtn}
          type="button"
          className={`btn bl-fbtn${filterCount ? " on" : ""}`}
          aria-haspopup={phone ? "dialog" : undefined}
          aria-expanded={phone ? undefined : filtersOpen}
          onClick={() => (phone ? onSheet() : setFiltersOpen(!filtersOpen))}
        >
          <Icon icon={SlidersHorizontal} />
          Filters{filterCount ? ` (${filterCount})` : ""}
        </button>
        <ViewMenu
          phone={phone}
          ctx={ctx}
          viewSwitch={viewSwitch}
          density={density}
          setDensity={setDensity}
          defaultHidden={defaultHidden}
          shelf={shelf}
          hasViews={saved.views.length > 0}
          onSaveView={() => setDialog("save")}
          onManageViews={() => setDialog("manage")}
        />
        {ctx.picking && ctx.tools?.showColumns ? (
          <button type="button" className="btn" onClick={() => ctx.setPicking(false)}>
            Done selecting
          </button>
        ) : null}
        {phone ? null : chips}
      </div>
      {phone ? chips : null}
      {!phone && filtersOpen ? (
        <section
          className="pn bx-filters"
          aria-label="Filters"
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.stopPropagation();
            closeFilters();
          }}
        >
          <BacklogFilters ctx={ctx} choices={choices} own={own} setOwn={setOwn} kind={kind} setKind={setKind} tagOpts={tagOpts} tagSel={tagSel} setTagSel={setTagSel} />
          <div className="bx-filters-foot">
            <button type="button" className="btn sm" disabled={!anyFilter} onClick={clearAll}>
              Clear filters
            </button>
            <button type="button" className="btn ghost sm" onClick={closeFilters}>
              Close
            </button>
          </div>
        </section>
      ) : null}
      {anyFilter ? (
        <div className="bl-chips bx-chips">
          {own !== defaultOwn ? <Chip label="Games" value={own === "all" ? "All" : "Owned"} onRemove={() => setOwn(defaultOwn)} /> : null}
          {kind !== "all" ? <Chip label="Kind" value={KINDS.find(([k]) => k === kind)![1]} onRemove={() => setKind("all")} /> : null}
          {tagSel.length ? <Chip label="Tags" value={tagSel.join(", ")} onRemove={() => setTagSel([])} /> : null}
          {ctx.chips}
          <button type="button" className="btn ghost sm" onClick={clearAll}>
            Clear all
          </button>
        </div>
      ) : null}
      {order}
      <OngoingSuggestions />
      <SavedViewDialogs open={dialog} onClose={() => setDialog(null)} views={saved.views} commit={saved.commit} current={current} />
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


/** Phone filters: the same set as the panel on a wide screen, in a bottom sheet. */
function FilterSheet({ open, onClose, onClear, ...filters }: FilterProps & { open: boolean; onClose: () => void; onClear: () => void }) {
  const { ctx } = filters;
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
      <BacklogFilters {...filters} />
    </Dialog>
  );
}

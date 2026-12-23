import { BadgeCheck, ChevronDown, Plus, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { formatDuration } from "@gt/core";
import { DataTable, type Column, type TableContext, type TableGroups } from "../components/DataTable.tsx";
import { DeleteBar } from "../components/backlog/DeleteSelected.tsx";
import { useViewPref, ViewSwitcher, type GalleryConfig } from "../components/views/index.ts";
import { applyFilters } from "../components/table/facets.ts";
import { AddGameButton } from "../components/editor/AddGameButton.tsx";
import { openAddGame } from "../components/editor/store.ts";
import { AddSearch } from "../components/wishlist/AddSearch.tsx";
import { CheckedCell, CutChip, DealMark, LowestCell, OfferCell, PriceCell, ShownOffers, StoreCell } from "../components/wishlist/cells.tsx";
import { goodDeal, lowestEver } from "../components/wishlist/deal.ts";
import { StoreList } from "../components/wishlist/StoreList.tsx";
import { decadeOf, GROUP_LABEL, isNotOutYet, releaseSection, releaseSortKey, releaseText, sectionLabel, sortDecades, STATUS_ORDER, titleSortKey, type GroupBy } from "../components/wishlist/release.ts";
import { TargetDialog } from "../components/wishlist/TargetEditor.tsx";
import { EditPriceDialog } from "../components/wishlist/EditPriceDialog.tsx";
import { formatMinor, formatTotals, sumByCurrency } from "../components/wishlist/price.ts";
import { PriceHistoryDialog } from "../components/wishlist/PriceHistory.tsx";
import { findOffer } from "../components/wishlist/history.ts";
import { useCheckAll, useCheckPrice, useShownStores, useWishlist, type WishlistItem } from "../components/wishlist/queries.ts";
import { Kebab, markBought, RowMenu, type RowPop } from "../components/wishlist/RowMenu.tsx";
import type { SwipeActions } from "../components/rows/useSwipe.tsx";
import { useRunAction } from "../lib/actions.ts";
import { FromSteam, SteamSyncNote, SteamWishlistBanner } from "../components/steam/wishlistSync.tsx";
import { EmptyState, ErrorState, GameArt, Icon } from "../components/ui.tsx";
import { usePhone } from "../lib/use-media.ts";
import { useOpenGame, type RootSearch } from "../router.tsx";
import "../styles/backlog.css";
import "../styles/wishlist.css";
import { PlatformLabel, platformFacet } from "../components/platforms/PlatformIcon.tsx";
import { EmptyArt } from "../components/icons/EmptyArt.tsx";

const dash = <span className="dash">—</span>;
const getRowId = (r: WishlistItem) => r.id;
/** Prices go to CSV as the text the table shows, with the currency symbol ("£19.99"). */
const minorCsv = (m: number | null | undefined, currency: string) => (m == null ? "" : formatMinor(m, currency));
/** A length of 0 means HowLongToBeat has no time yet (an unreleased game), so it reads as unknown, never as "0h 00m". */
const known = (m: number | null | undefined) => (m ? m : null);
const fmtLen = (m: number | null) => (known(m) == null ? dash : formatDuration(m!));
const niceDate = (d: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : null);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const CROWDED_OUT = new Set(["platform", "main", "added"]);
/** How many games each decade and price chip would show. */
type ChipCounts = { all: number; decade: ReadonlyMap<string, number>; deals: number };

const GROUP_KEY = "gt.wishlist.group";
const COLLAPSED_KEY = "gt.wishlist.collapsed";
const readGroup = (): GroupBy => {
  try {
    const v = localStorage.getItem(GROUP_KEY);
    return v === "decade" || v === "none" ? v : "status";
  } catch {
    return "status";
  }
};
const readCollapsed = (): Set<string> => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]");
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
};
/** What the Released cell shows. */
function ReleasedCell({ item }: { item: WishlistItem }) {
  const { text, relative, full } = releaseText(item);
  if (!text) return dash;
  return relative ? (
    <span className="wl-rel2" title={full ?? undefined}>
      <span>{text}</span> <span className="wl-rel-sub">{relative}</span>
    </span>
  ) : (
    <span title={full ?? undefined}>{text}</span>
  );
}

/** Gallery and phone cards: the date or note for games that aren't plain "out" with a year. */
function ReleaseNote({ item }: { item: WishlistItem }) {
  if (releaseSection(item) === "out") return null;
  const { text, relative, full } = releaseText(item);
  return text ? (
    <span className="wl-gdate" title={relative ? `Out ${relative}` : (full ?? undefined) /* the card is too narrow to print the distance */}>
      {text}
    </span>
  ) : null;
}

const save = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* private mode: the choice lasts for this visit */
  }
};

export function WishlistPage() {
  const wl = useWishlist();
  const openGame = useOpenGame();
  const navigate = useNavigate();
  const phone = usePhone();
  const [view, setView, shownView] = useViewPref("wishlist");
  const { check, busy: checkingOne } = useCheckPrice();
  const all = useCheckAll();
  const inputRef = useRef<HTMLInputElement>(null);
  const [pop, setPop] = useState<RowPop | null>(null);
  const [popOpen, setPopOpen] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [alerting, setAlerting] = useState<number | null>(null);
  const [history, setHistory] = useState<number | null>(null);
  const [groupBy, setGroupByState] = useState<GroupBy>(readGroup);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(readCollapsed);
  const [decade, setDecade] = useState<string | null>(null);
  const [dealsOnly, setDealsOnly] = useState(false);
  const [openRows, setOpenRows] = useState<ReadonlySet<number>>(() => new Set());
  const setGroupBy = useCallback((g: GroupBy) => {
    setGroupByState(g);
    save(GROUP_KEY, g);
  }, []);
  const toggleGroup = useCallback((key: string) => {
    setCollapsed((c) => {
      const n = new Set(c);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      save(COLLAPSED_KEY, JSON.stringify([...n]));
      return n;
    });
  }, []);
  const toggleRow = useCallback((id: number) => {
    setOpenRows((c) => {
      const n = new Set(c);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }, []);
  const shown = useShownStores();
  const items = useMemo(() => wl.data ?? [], [wl.data]);
  // The first game added swaps the bare page for the table; the search is then focused again, ready for the next one.
  const wasBare = useRef(false);
  const bare = !wl.isLoading && items.length === 0;
  useEffect(() => {
    if (bare) wasBare.current = true;
  }, [bare]);
  const decades = useMemo(() => sortDecades(items.map(decadeOf)), [items]);
  // A chosen decade that no longer has games (the last one was removed) stops filtering.
  const activeDecade = decade && decades.includes(decade) ? decade : null;
  const dealCount = useMemo(() => items.filter((i) => goodDeal(i)).length, [items]);
  // Like a decade, the deals filter stops applying once nothing matches it.
  const activeDeals = dealsOnly && dealCount > 0;
  const search = useMemo(
    () => (activeDecade || activeDeals ? (r: WishlistItem) => (!activeDecade || decadeOf(r) === activeDecade) && (!activeDeals || goodDeal(r) != null) : undefined),
    [activeDecade, activeDeals],
  );
  /** What each decade and price chip would show: the column filters and the other chip row apply, never its own. */
  const chipCounts = (colFilters: Record<string, string[]>): ChipCounts => {
    const found = applyFilters(items, columns, colFilters);
    const forDecade = activeDeals ? found.filter((i) => goodDeal(i)) : found;
    const decade = new Map<string, number>();
    for (const i of forDecade) decade.set(decadeOf(i), (decade.get(decadeOf(i)) ?? 0) + 1);
    return { all: forDecade.length, decade, deals: found.filter((i) => (!activeDecade || decadeOf(i) === activeDecade) && goodDeal(i)).length };
  };
  const clearFilters = () => {
    setDecade(null);
    setDealsOnly(false);
  };
  const groupKey = useCallback((r: WishlistItem) => (groupBy === "decade" ? decadeOf(r) : sectionLabel(releaseSection(r))), [groupBy]);
  const groups = useMemo<TableGroups<WishlistItem> | undefined>(
    () =>
      groupBy === "none"
        ? undefined
        : { key: groupKey, order: groupBy === "decade" ? decades : [...STATUS_ORDER], label: (k) => (k === "Unknown" ? "Release year unknown" : k), collapsed: new Set([...collapsed].filter((k) => k.startsWith(`${groupBy}:`)).map((k) => k.slice(groupBy.length + 1))), onToggle: (k) => toggleGroup(`${groupBy}:${k}`) },
    [groupBy, groupKey, decades, collapsed, toggleGroup],
  );
  const alertItem = alerting != null ? items.find((i) => i.id === alerting) : undefined;
  const editingItem = editing != null ? items.find((i) => i.id === editing) : undefined;
  const historyItem = history != null ? items.find((i) => i.id === history) : undefined;

  // `?add=1` opens the Add game sheet on Wishlist, then tidies the URL.
  const addParam = (useSearch({ strict: false }) as RootSearch).add;
  useEffect(() => {
    if (addParam === 1) {
      openAddGame({ status: "wishlist" });
      void navigate({ to: ".", replace: true, search: (prev: Record<string, unknown>) => ({ ...prev, add: undefined }) } as never);
    }
  }, [addParam, navigate]);

  const openMenu = useCallback((item: WishlistItem, anchor: HTMLElement) => {
    // The "..." button can sit past the table's right edge when store columns are shown. Bring it into view first and
    // open the menu a frame later: the shared Menu closes on any scroll, and the scroll event lands after this click.
    anchor.scrollIntoView({ block: "nearest", inline: "nearest" });
    setPop({ item, anchor });
    requestAnimationFrame(() => requestAnimationFrame(() => setPopOpen(true)));
  }, []);
  const closeMenu = useCallback(() => setPopOpen(false), []);
  const onOpenRow = useCallback((r: WishlistItem) => openGame(r.id), [openGame]);
  const { run } = useRunAction();
  /** Phone rows: swipe left once you've bought it. */
  const swipe = useCallback(
    (r: WishlistItem): SwipeActions => ({ end: { label: "To backlog", name: `Move to backlog: ${r.title}`, icon: BadgeCheck, run: () => markBought(run, r) } }),
    [run],
  );
  const editPrice = useCallback((i: WishlistItem) => setEditing(i.id), []);
  const showHistory = useCallback((i: WishlistItem) => setHistory(i.id), []);

  const art = 64;
  const columns: Column<WishlistItem>[] = useMemo(() => {
    const all: Column<WishlistItem>[] = [
      {
        id: "title",
        header: "Title",
        frozen: true,
        sort: (r) => titleSortKey(r),
        csv: (r) => r.title,
        cell: (r) => (
          <div className="ttl">
            <GameArt game={r} w={art} />
            <span className="wl-ttl">
              <span className="wl-ttl-line">
                <span className="t" title={r.title}>
                  {r.title}
                </span>
                {r.fromSteam ? <FromSteam /> : null}
              </span>
              <DealMark item={r} short />
            </span>
          </div>
        ),
      },
      { id: "year", header: "Released", sortLabel: "Release date", align: "right", width: 96, hideOnPhone: true, sort: (r) => releaseSortKey(r), csv: (r) => releaseText(r).text, cell: (r) => <ReleasedCell item={r} /> },
      { id: "platform", header: "Platform", width: 92, hideOnPhone: true, sort: (r) => r.platform ?? "", csv: (r) => r.platform ?? "", filter: { value: (r) => r.platform ?? "—", label: platformFacet }, cell: (r) => (r.platform ? <PlatformLabel name={r.platform} /> : dash) },
      { id: "price", header: "Price", align: "right", width: 128, className: "wl-pcol", sort: (r) => r.price.effectiveMinor, csv: (r) => minorCsv(r.price.effectiveMinor, r.price.currency), cell: (r) => <PriceCell item={r} /> },
      ...shown.map(
        (name, i): Column<WishlistItem> => ({
          id: `shown-${i}`,
          header: name,
          sortLabel: `${name} price`,
          align: "right",
          width: 124,
          hideOnPhone: true,
          sort: (r) => findOffer(r.price.stores, name)?.priceMinor ?? null,
          csv: (r) => minorCsv(findOffer(r.price.stores, name)?.priceMinor, r.price.currency),
          cell: (r) => <OfferCell item={r} store={name} />,
        }),
      ),
      { id: "cut", header: "Discount", align: "right", width: 96, sort: (r) => (r.price.overrideMinor != null ? null : r.price.cutPct), csv: (r) => (r.price.overrideMinor != null ? null : r.price.cutPct), cell: (r) => <CutChip item={r} /> },
      { id: "lowest", header: "Lowest ever", align: "right", width: 76, hideOnPhone: true, sort: (r) => lowestEver(r.price), csv: (r) => minorCsv(lowestEver(r.price), r.price.currency), cell: (r) => <LowestCell item={r} /> },
      ...(shown.length
        ? []
        : [
            {
              id: "store",
              header: "Store",
              width: 84,
              hideOnPhone: true,
              sort: (r: WishlistItem) => r.price.store ?? "",
              csv: (r: WishlistItem) => r.price.store ?? "",
              filter: { value: (r: WishlistItem) => r.price.store ?? "—" },
              cell: (r: WishlistItem) => <StoreCell item={r} />,
            } satisfies Column<WishlistItem>,
          ]),
      { id: "checked", header: "Last checked", sortLabel: "Last checked", width: 92, hideOnPhone: true, sort: (r) => r.price.checkedAt, csv: (r) => r.price.checkedAt, cell: (r) => <CheckedCell item={r} /> },
      { id: "main", header: "Main", sortLabel: "Main story length", align: "right", width: 72, hideOnPhone: true, sort: (r) => known(r.hltbMainMin), csv: (r) => (known(r.hltbMainMin) == null ? "" : formatDuration(r.hltbMainMin!)), cell: (r) => fmtLen(r.hltbMainMin) },
      { id: "added", header: "Added", sortLabel: "Date added", align: "right", width: 92, hideOnPhone: true, sort: (r) => r.addedOn, csv: (r) => r.addedOn, cell: (r) => niceDate(r.addedOn) ?? dash },
      {
        id: "actions",
        header: "",
        width: 84,
        cell: (r) => (
          <div className="wl-acts">
            <button type="button" className="ibtn2 wl-more" aria-label={`Show every store price for ${r.title}`} aria-expanded={openRows.has(r.id)} title="Every store's price" onClick={() => toggleRow(r.id)}>
              <Icon icon={ChevronDown} />
            </button>
            <Kebab item={r} onOpen={openMenu} />
          </div>
        ),
      },
      // With store columns the table would outgrow a laptop screen and push the "..." button out of sight, so the
      // columns that matter least for prices (all in the drawer) step aside.
    ];
    return shown.length ? all.filter((c) => !CROWDED_OUT.has(c.id)) : all;
  }, [openMenu, shown, openRows, toggleRow]);

  const expanded = useCallback((r: WishlistItem) => (openRows.has(r.id) ? <StoreList item={r} /> : null), [openRows]);

  const gallery = useMemo<GalleryConfig<WishlistItem>>(
    () => ({
      art: (r) => r,
      title: (r) => r.title,
      overlay: (r) => <DealMark item={r} />,
      facts: (r) => (
        <>
          <ReleaseNote item={r} />
          <PriceCell item={r} compact />
          <CutChip item={r} />
          {r.price.store && r.price.effectiveMinor != null && r.price.overrideMinor == null ? <span className="wl-gstore">{r.price.store}</span> : null}
        </>
      ),
      actions: (r) => <Kebab item={r} onOpen={openMenu} />,
    }),
    [openMenu],
  );

  /** Phone card row: art, title, the price and the actions. */
  const card = useCallback(
    (r: WishlistItem, open: (row: WishlistItem) => void) => (
      <>
        <GameArt game={r} w={64} />
        <button type="button" className="bc-t" onClick={() => open(r)}>
          {r.title}
        </button>
        <Kebab item={r} onOpen={openMenu} />
        <div className="bc-facts wl-facts">
          <ReleaseNote item={r} />
          <PriceCell item={r} />
          <CutChip item={r} />
          <DealMark item={r} />
          {r.price.store && !shown.length ? <span>{r.price.store}</span> : null}
          <ShownOffers item={r} stores={shown} />
          {known(r.hltbMainMin) != null ? <span>{formatDuration(r.hltbMainMin!)} main</span> : null}
        </div>
      </>
    ),
    [openMenu, shown],
  );

  if (wl.isError && !wl.data) return <ErrorState error={wl.error} retry={() => void wl.refetch()} />;
  const loading = wl.isLoading;
  const emptyList = (
    <EmptyState
      art={<EmptyArt name="wishlist" />}
      title="Your wishlist is empty"
      action={
        <button type="button" className="btn primary" onClick={() => inputRef.current?.focus()}>
          <Icon icon={Plus} />
          Search for a game
        </button>
      }
    >
      Add games you want but don't own yet. The server checks their prices on IsThereAnyDeal or Steam, and you can set your own price by hand. Games you buy move to your backlog.
    </EmptyState>
  );

  // Nothing on it at all: no columns, sort or selection to show, just the title, the search and Add game.
  if (bare)
    return (
      <>
        <div className="bl-bar wl-bar bl-bare">
          <h1>Wishlist</h1>
          <AddSearch inputRef={inputRef} />
          <div className="bl-end">
            <AddGameButton status="wishlist" primary />
          </div>
        </div>
        <SteamWishlistBanner />
        <SteamSyncNote />
        <div className="pn">{emptyList}</div>
      </>
    );

  return (
    <>
      <div className="bl-table wl-page">
        <DataTable<WishlistItem>
          rows={items}
          columns={columns}
          getId={getRowId}
          gameId={getRowId}
          selectable
          after={(ctx) => (ctx.selected.length ? <DeleteBar games={ctx.selected.map((r) => ({ id: r.id, title: r.title }))} onClear={ctx.clearSelection} /> : null)}
          label="Wishlist table"
          tableId="wishlist"
          density="comfortable"
          virtual={{ row: 48, head: 40 }}
          fill
          groups={groups}
          expanded={openRows.size ? expanded : undefined}
          search={search}
          minWidth={phone ? 900 : (shown.length ? 732 : 960) + shown.length * 124}
          initialSort={{ id: "title", desc: false }}
          onOpen={onOpenRow}
          card={card}
          swipe={swipe}
          view={shownView}
          gallery={gallery}
          barEnd={phone ? <ViewSwitcher value={view} onChange={setView} /> : null}
          loading={loading}
          skeletonRows={14}
          skeletonArt={art}
          onClear={clearFilters}
          toolbar={(ctx) => <Toolbar focusSearch={wasBare.current} ctx={ctx} phone={phone} total={items.length} loading={loading} inputRef={inputRef} view={view} setView={setView} all={all} groupBy={groupBy} setGroupBy={setGroupBy} decades={decades} counts={chipCounts(ctx.filters)} decade={activeDecade} setDecade={setDecade} hasDeals={dealCount > 0} dealsOnly={activeDeals} setDealsOnly={setDealsOnly} />}
          status={(ctx) => <Status ctx={ctx} total={items.length} />}
        />
      </div>
      <RowMenu pop={pop} open={popOpen} onClose={closeMenu} onEditPrice={editPrice} onCheck={(i) => void check(i)} onDetails={openGame} onHistory={showHistory} onAlert={(i) => setAlerting(i.id)} />
      {alertItem ? <TargetDialog key={alertItem.id} item={alertItem} onClose={() => setAlerting(null)} /> : null}
      {editingItem ? <EditPriceDialog key={editingItem.id} item={editingItem} onClose={() => setEditing(null)} /> : null}
      {historyItem ? <PriceHistoryDialog key={historyItem.id} item={historyItem} onClose={() => setHistory(null)} /> : null}
      <span className="vh" aria-live="polite">
        {checkingOne.size ? "Checking a price" : ""}
      </span>
    </>
  );
}

function Toolbar({
  focusSearch,
  ctx,
  phone,
  total,
  loading,
  inputRef,
  view,
  setView,
  all,
  groupBy,
  setGroupBy,
  decades,
  counts,
  decade,
  setDecade,
  hasDeals,
  dealsOnly,
  setDealsOnly,
}: {
  focusSearch: boolean;
  ctx: TableContext<WishlistItem>;
  phone: boolean;
  total: number;
  loading: boolean;
  inputRef: React.RefObject<HTMLInputElement | null>;
  view: ReturnType<typeof useViewPref>[0];
  setView: (v: ReturnType<typeof useViewPref>[0]) => void;
  all: ReturnType<typeof useCheckAll>;
  groupBy: GroupBy;
  setGroupBy: (g: GroupBy) => void;
  decades: string[];
  counts: ChipCounts;
  decade: string | null;
  setDecade: (d: string | null) => void;
  hasDeals: boolean;
  dealsOnly: boolean;
  setDealsOnly: (on: boolean) => void;
}) {
  const totals = sumByCurrency(ctx.rows);
  const unreleased = ctx.rows.filter((r) => isNotOutYet(r)).length;
  const unpriced = ctx.rows.length - unreleased - totals.reduce((n, t) => n + t.count, 0);
  const count = ctx.rows.length === total ? plural(total, "game", "games") : `${ctx.rows.length} of ${total} games`;
  const summary = loading
    ? ""
    : total === 0
      ? ""
      : `${count}${totals.length ? `, ${formatTotals(totals)} at today's prices` : ""}${unpriced > 0 && totals.length ? ` (${unpriced} not priced yet)` : unpriced > 0 ? ", none priced yet" : ""}`;
  const checkBtn = (
    <button type="button" className="btn" disabled={all.checking > 0 || total === 0} onClick={() => void all.start()} title="Check every price now">
      <Icon icon={RefreshCw} className={all.checking ? "spin" : undefined} />
      {all.checking ? `Checking ${all.checking}…` : "Check prices"}
    </button>
  );
  return (
    <>
      <div className="bl-bar wl-bar">
        <h1>Wishlist</h1>
        <AddSearch inputRef={inputRef} autoFocus={focusSearch} />
        {phone ? null : (
          <div className="bl-end">
            <span className="wl-sum" aria-live="polite">
              {summary}
            </span>
            <ViewSwitcher value={view} onChange={setView} />
            {ctx.tableTools}
            {checkBtn}
            <AddGameButton status="wishlist" primary />
          </div>
        )}
        {phone ? (
          <div className="wl-pbar">
            <span className="wl-sum" aria-live="polite">
              {summary}
            </span>
            {checkBtn}
            <AddGameButton status="wishlist" primary />
          </div>
        ) : null}
      </div>
      {total > 1 ? (
        <div className="wl-gbar">
          <div className="wl-gb-set" role="group" aria-label="Group games by">
            <span className="wl-gb-l">Group by</span>
            <div className="wl-seg">
              {(["status", "decade", "none"] as const).map((g) => (
                <button key={g} type="button" aria-pressed={groupBy === g} onClick={() => setGroupBy(g)}>
                  {GROUP_LABEL[g]}
                </button>
              ))}
            </div>
          </div>
          {decades.length > 1 ? (
            <div className="wl-gb-set" role="group" aria-label="Filter by decade">
              <span className="wl-gb-l">Decade</span>
              <div className="wl-chips">
                <button type="button" className={`wl-chip${counts.all === 0 ? " is-zero" : ""}`} aria-pressed={decade == null} onClick={() => setDecade(null)}>
                  All
                  <span className="wl-chip-n">{counts.all}</span>
                </button>
                {decades.map((d) => (
                  <button key={d} type="button" className={`wl-chip${counts.decade.get(d) ? "" : " is-zero"}`} aria-pressed={decade === d} onClick={() => setDecade(decade === d ? null : d)}>
                    {d}
                    <span className="wl-chip-n">{counts.decade.get(d) ?? 0}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {hasDeals ? (
            <div className="wl-gb-set" role="group" aria-label="Filter by price">
              <span className="wl-gb-l">Price</span>
              <div className="wl-chips">
                <button type="button" className={`wl-chip${counts.deals === 0 ? " is-zero" : ""}`} aria-pressed={dealsOnly} onClick={() => setDealsOnly(!dealsOnly)}>
                  Good deals
                  <span className="wl-chip-n">{counts.deals}</span>
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
      <SteamWishlistBanner />
      <SteamSyncNote />
    </>
  );
}

function Status({ ctx, total }: { ctx: TableContext<WishlistItem>; total: number }) {
  const n = ctx.rows.length;
  const onSale = ctx.rows.filter((r) => r.price.overrideMinor == null && (r.price.cutPct ?? 0) > 0).length;
  const soon = ctx.rows.filter((r) => isNotOutYet(r)).length;
  const mine = ctx.rows.filter((r) => r.price.overrideMinor != null).length;
  return (
    <>
      <span>
        <b>{n === total ? n : `${n} of ${total}`}</b> {total === 1 ? "game" : "games"}
      </span>
      <span>
        <b>{onSale}</b> on sale
      </span>
      {soon ? (
        <span>
          <b>{soon}</b> not out yet
        </span>
      ) : null}
      {mine ? (
        <span>
          <b>{mine}</b> with your own price
        </span>
      ) : null}
    </>
  );
}

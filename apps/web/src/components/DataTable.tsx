import { useVirtualizer } from "@tanstack/react-virtual";
import { ChevronDown, Filter, X } from "lucide-react";
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type CSSProperties, type Dispatch, type KeyboardEvent, type MouseEvent, type ReactNode, type SetStateAction } from "react";
import { preloadGameDrawer } from "./GameDrawer.tsx";
import { Menu } from "./Menu.tsx";
import { NoMatches } from "./NoMatches.tsx";
import { useSwipe, type SwipeActions } from "./rows/useSwipe.tsx";
import { Icon } from "./ui.tsx";
import { Gallery, type GalleryConfig } from "./views/Gallery.tsx";
import { SortControl } from "./views/SortControl.tsx";
import { csvText } from "./table/exportCsv.ts";
import { applyFilters, facetCounts } from "./table/facets.ts";
import { downloadCsv, isoDay } from "./table/csv.ts";
import { TableTools } from "./table/TableTools.tsx";
import type { ColumnPrefs } from "./table/columnPrefs.ts";
import { useColumnPrefs } from "./table/useColumnPrefs.ts";
import { useColumnResize } from "./table/useColumnResize.ts";
import { isPinnedEnd } from "./table/columnWidths.ts";
import type { SortState, ViewMode } from "./views/types.ts";
import { usePhone } from "../lib/use-media.ts";
import "../styles/table.css";

/**
 * The one table component every section uses (direction D "sheet" table):
 * sticky header, frozen leading columns, a column with id "actions" pinned at the right edge, columns resized by dragging the
 * header edges (with a `tableId`), click-to-sort, funnel filters per column with removable chips,
 * multi-select with Space/x, ↑/↓/j/k keyboard movement, Enter or click opens a row, Esc clears,
 * and a status line (row count, selection, sums).
 *
 * With a `gallery` config and `view="gallery"` the same rows, search, facet filters, sort and selection render as a grid of art cards
 * (see views/Gallery.tsx) with a sort control; the table headers and that control edit one sort state. The page owns `view`
 * (use `useViewPref` and `ViewSwitcher` from components/views).
 *
 * Rows are memoized: a row re-renders only when its own data, selection or keyboard state changes, so pass stable `columns`
 * (useMemo) and let the table read the latest `getId` / `onOpen` / `rowClassName` itself. With a `card` renderer the phone
 * layout is a stacked list of card rows (no horizontal scroll) instead of the table. On phones the `selectable` checkboxes
 * of card rows and the gallery stay hidden until "Select" is tapped, and `swipe` gives a card row its swipe actions.
 */
export interface Column<T> {
  id: string;
  header: string;
  /** Cell content. */
  cell: (row: T) => ReactNode;
  /** Value used for sorting; null/undefined sort last. Omit to make the column unsortable. */
  sort?: (row: T) => number | string | null | undefined;
  /** Name in the sort control (gallery and phone) when the header is too terse, e.g. "100%" becomes "100% hours". */
  sortLabel?: string;
  /** Facet filter: each row's value(s); the menu lists distinct values with counts. */
  filter?: {
    value: (row: T) => string | string[];
    label?: (v: string) => ReactNode;
    order?: string[];
    /** Name used in the menu and chip when it differs from the column header (e.g. a Type facet on the Title column). */
    name?: string;
  };
  width?: number;
  /** Narrowest the column may be dragged (never wider than `width`). */
  minWidth?: number;
  align?: "right";
  /** Frozen at the left while scrolling sideways (needs width). Frozen columns must come first. */
  frozen?: boolean;
  /** Not rendered below 760px (the column is left out of the DOM, not hidden with CSS). */
  hideOnPhone?: boolean;
  className?: string;
  /** The column's name in the CSV file, when the header says something else. */
  csvHeader?: string;
  /** Plain-text value for "Export CSV" (the cell is React, which can't be exported). Without it the export falls back to the sort value, then the facet value. */
  csv?: (row: T) => string | number | null;
}

export type { SortState, ViewMode };

/**
 * Sections: rows are put in the order of `order` (stable inside a section, so the sort still applies within each one) and a header
 * row with a collapse button starts each non-empty section. Collapsed sections hide their rows but still count in `ctx.rows`.
 * Sections turn windowing off, so use them for lists that stay modest.
 */
export interface TableGroups<T> {
  key: (row: T) => string;
  /** Section keys in display order; keys not listed come last, in first-seen order. */
  order: string[];
  /** The text of a section header (a count is added). */
  label?: (key: string) => ReactNode;
  collapsed: ReadonlySet<string>;
  onToggle: (key: string) => void;
}

/** One headed part of a wall. */
export interface WallSection<T> {
  key: string;
  /** Names the section's list for screen readers. */
  label: string;
  heading: ReactNode;
  rows: T[];
}

export interface WallConfig<T> extends GalleryConfig<T> {
  /** Cuts the sorted and filtered rows into headed sections; null gives one wall without headings. */
  sections?: (rows: T[], sort: SortState | undefined) => WallSection<T>[] | null;
  /** Narrowest a card gets on desktop for this many cards, so a short wall has larger covers. */
  cardWidth?: (count: number) => number;
}

export interface TableContext<T> {
  rows: T[];
  selected: T[];
  clearSelection: () => void;
  chips: ReactNode;
  filtersActive: boolean;
  /** Active facet values per column id. */
  filters: Record<string, string[]>;
  setFilter: (columnId: string, values: string[]) => void;
  /** Drop every column facet filter. */
  clearFilters: () => void;
  /** "Nothing matches these filters" with a button that clears the page's filters and the column ones (for a `custom` view). */
  noMatches: ReactNode;
  /** The current sort and a way to set it (for saved views). */
  sort: SortState | undefined;
  setSort: (s: SortState | undefined) => void;
  /** Facet columns with their distinct values and counts, for building filter UI outside the header (phone sheet). */
  /** The "Columns" and "Export CSV" buttons (needs `tableId`); put them in the toolbar. Null without a `tableId`. */
  tableTools: ReactNode;
  /** The same two jobs for a page that puts them in a menu of its own (needs `tableId`). */
  tools: { columns: Column<T>[]; prefs: ColumnPrefs; setPrefs: (p: ColumnPrefs) => void; showColumns: boolean; exportCsv: () => void; canExport: boolean } | null;
  /** Whether rows are being picked (only with `selectMode`, or on a phone). Stopping drops the selection. */
  picking: boolean;
  setPicking: (on: boolean) => void;
  facets: { id: string; name: string; label?: (v: string) => ReactNode; options: [value: string, count: number][] }[];
}

const collator = new Intl.Collator("en-GB", { numeric: true });

const facetName = <T,>(col: Column<T>) => col.filter?.name ?? col.header;
const C0_STYLE: CSSProperties = { left: 0 };
/** The blank column that takes the spare room once the title has a width of its own. */
const FILLER = { id: "__fill", header: "", cell: () => null };

interface Meta<T> {
  id: string;
  cls: string;
  style?: CSSProperties;
  cell: (row: T) => ReactNode;
}

interface RowProps<T> {
  r: T;
  id: number | string;
  isSel: boolean;
  isActive: boolean;
  /** 1-based row number for assistive tech (rows outside the window are not in the DOM). */
  ri?: number;
  selectable: boolean;
  metas: Meta<T>[];
  className: string;
  onToggle: (id: number | string) => void;
  onRowClick: (row: T, e: MouseEvent<HTMLElement>) => void;
  /** Rows that open something start loading it on hover or focus. */
  warm: boolean;
  /** The game this row is about (for the right-click menu). */
  gid?: number;
}

const Row = memo(function Row<T>({ r, id, isSel, isActive, ri, selectable, metas, className, onToggle, onRowClick, warm, gid }: RowProps<T>) {
  return (
    <tr data-id={id} data-game-id={gid} aria-rowindex={ri} className={`${isSel ? "is-sel " : ""}${isActive ? "is-kb " : ""}${className}`} aria-selected={selectable ? isSel : undefined} onClick={(e) => onRowClick(r, e)} onPointerEnter={warm ? preloadGameDrawer : undefined} onFocus={warm ? preloadGameDrawer : undefined}>
      {selectable ? (
        <td className="fz c0" style={C0_STYLE}>
          <input type="checkbox" className="cb" checked={isSel} onChange={() => onToggle(id)} aria-label="Select row" />
        </td>
      ) : null}
      {metas.map((m) => (
        <td key={m.id} className={m.cls} style={m.style}>
          {m.cell(r)}
        </td>
      ))}
    </tr>
  );
}) as <T>(p: RowProps<T>) => ReactNode;

interface CardProps<T> {
  r: T;
  id: number | string;
  isSel: boolean;
  selectable: boolean;
  card: (row: T, open: (row: T) => void) => ReactNode;
  className: string;
  onToggle: (id: number | string) => void;
  onRowClick: (row: T, e: MouseEvent<HTMLElement>) => void;
  open: (row: T) => void;
  warm: boolean;
  gid?: number;
  swipe?: (row: T) => SwipeActions | null;
}

const CardRow = memo(function CardRow<T>({ r, id, isSel, selectable, card, className, onToggle, onRowClick, open, warm, gid, swipe }: CardProps<T>) {
  // While rows are being ticked nothing swipes.
  const acts = selectable || !swipe ? null : swipe(r);
  const sw = useSwipe<HTMLLIElement>(acts);
  return (
    <li ref={sw.ref} {...sw.handlers} className={`cr${isSel ? " is-sel" : ""}${selectable ? " selectable" : ""}${acts ? " cr-swipe" : ""} ${className}`} data-id={id} data-game-id={gid} onClick={(e) => onRowClick(r, e)} onPointerEnter={warm ? preloadGameDrawer : undefined} onFocus={warm ? preloadGameDrawer : undefined}>
      {sw.buttons}
      {selectable ? (
        <label className="cr-chk">
          <input type="checkbox" className="cb" checked={isSel} onChange={() => onToggle(id)} aria-label="Select row" />
        </label>
      ) : null}
      {card(r, open)}
    </li>
  );
}) as <T>(p: CardProps<T>) => ReactNode;

export function DataTable<T>({
  rows,
  columns,
  getId,
  gameId,
  label,
  selectable = false,
  onOpen,
  initialSort,
  roomy = false,
  density,
  minWidth = 900,
  empty,
  onClear,
  filterState,
  toolbar,
  status,
  after,
  fill = true,
  rowClassName,
  search,
  card,
  loading = false,
  skeletonRows = 24,
  skeletonArt,
  virtual,
  view = "table",
  custom,
  gallery,
  wall,
  barEnd,
  tableId,
  defaultHidden,
  groups,
  expanded,
  swipe,
  selectMode = false,
}: {
  rows: T[];
  columns: Column<T>[];
  getId: (row: T) => number | string;
  /** The game each row is about, when `getId` is not the game id. Rows carry it as data-game-id for the right-click menu. */
  gameId?: (row: T) => number | undefined;
  label: string;
  selectable?: boolean;
  onOpen?: (row: T) => void;
  initialSort?: SortState;
  /** Same as `density="comfortable"`. */
  roomy?: boolean;
  /** Row height: compact 36, comfortable 48. Without it, `roomy` picks 46 and the default is 36. */
  density?: "comfortable" | "compact";
  minWidth?: number;
  /** Shown instead of the rows when there is nothing at all yet. Without it an empty list means the filters left nothing. */
  empty?: ReactNode;
  /** Clears the page's own search and filters; "Clear filters" runs it and drops the column filters too. */
  onClear?: () => void;
  /** The column filters, when the page needs them outside the table. */
  filterState?: [Record<string, string[]>, Dispatch<SetStateAction<Record<string, string[]>>>];
  toolbar?: (ctx: TableContext<T>) => ReactNode;
  status?: (ctx: TableContext<T>) => ReactNode;
  /** Rendered after the table with the same context (e.g. a filter sheet). */
  after?: (ctx: TableContext<T>) => ReactNode;
  /** Fill the remaining viewport height with internal scrolling (sticky header). */
  fill?: boolean;
  rowClassName?: (row: T) => string | undefined;
  /** Text filter applied before facets (e.g. a title search box owned by the page). */
  search?: (row: T) => boolean;
  /** Phone layout: the content of one card row (art, title, key facts, actions). `open` opens the row. Omit to keep the table on phone. */
  card?: (row: T, open: (row: T) => void) => ReactNode;
  /** Show skeleton rows of the final row height instead of the body (reserves the loaded height, so nothing shifts). */
  loading?: boolean;
  skeletonRows?: number;
  /** Width of a game-art placeholder in the first column of a skeleton row. */
  skeletonArt?: number;
  /**
   * Windowing for long lists: only the rows in (or near) view are mounted, between two spacer rows, so sorting, selecting and filtering
   * stay cheap however many rows there are. Needs fixed pixel heights (row and header, as set by the density classes). Only kicks in
   * above 50 rows; the browser's find-in-page can't see rows that are not mounted.
   */
  virtual?: { row: number; head: number };
  /** The page's own layout of the same filtered, sorted rows, in place of every built-in view (Handheld's shelf). */
  custom?: (ctx: TableContext<T>) => ReactNode;
  /** Which layout to show. "gallery" needs a `gallery` config and "wall" a `wall` config. Default "table". */
  view?: ViewMode;
  /** What a card shows in the gallery view. Memoize it (useMemo) so cards are not all re-rendered. */
  gallery?: GalleryConfig<T>;
  /** The wall view: a gallery of its own cards, optionally cut into headed sections. Memoize it too. */
  wall?: WallConfig<T>;
  /** Extra controls at the end of the bar above the gallery or the phone list (e.g. the view switch on a phone). */
  barEnd?: ReactNode;
  /** Short stable name ("backlog"). Turns on the Columns chooser (remembered as `gt.<tableId>.columns`) and Export CSV (`<tableId>-<date>.csv`). */
  tableId?: string;
  /** Column ids that start hidden until the user chooses columns. */
  defaultHidden?: readonly string[];
  /** Split the rows into collapsible sections (table and gallery). */
  groups?: TableGroups<T>;
  /** Extra content under a row (an expanded detail row). Return null for rows that are closed. Table view only. */
  expanded?: (row: T) => ReactNode;
  /** Phone card rows: the actions uncovered by swiping a row. Keep it stable (useCallback), rows are memoized. */
  swipe?: (row: T) => SwipeActions | null;
  /**
   * Checkboxes stay away until the page's "Select" (ctx.setPicking) or the x key, on wide screens too. The page also has its
   * own "Sort by" and view switch, so the bar above cards and the gallery only shows while picking.
   */
  selectMode?: boolean;
}) {
  const phone = usePhone();
  const wallOn = view === "wall" && wall != null;
  const cardCfg = wallOn ? wall : view === "gallery" ? gallery : undefined;
  const galleryOn = cardCfg != null;
  const cards = phone && card != null && !galleryOn;
  // Phones keep the lists clean: checkboxes appear after "Select".
  const picker = selectable && (selectMode || (phone && (cards || galleryOn)));
  const [picking, setPickingState] = useState(false);
  const checks = selectable && (!picker || picking);
  const [sort, setSort] = useState<SortState | undefined>(initialSort);
  const ownFilters = useState<Record<string, string[]>>({});
  const [filters, setFilters] = filterState ?? ownFilters;
  const [selectedIds, setSelectedIds] = useState<Set<number | string>>(() => new Set());
  const [active, setActive] = useState(-1);
  const [menu, setMenu] = useState<{ col: Column<T>; anchor: HTMLElement } | null>(null);
  const [scrolled, setScrolled] = useState(false);
  // More columns off the right edge: a soft fade over that edge says the table scrolls sideways.
  const [moreRight, setMoreRight] = useState(false);
  const [viewWidth, setViewWidth] = useState<number>();
  const wrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const m = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
      setMoreRight((v) => (v === m ? v : m));
      setViewWidth(el.clientWidth);
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const tbl = el.querySelector("table");
    if (tbl) ro.observe(tbl);
    measure();
    return () => ro.disconnect();
    // shownColumns is declared further down, so key on the things that change the table's width.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, minWidth, phone, view, custom == null]);
  const scrollToActive = useRef(false);

  // Latest props, read by stable callbacks so rows are not invalidated by inline lambdas.
  // `tick` is set while picking on a phone: a tap on a row then ticks it instead of opening the game.
  const latest = useRef<{ getId: (row: T) => number | string; onOpen?: (row: T) => void; rowClassName?: (row: T) => string | undefined; tick: boolean }>({ getId, onOpen, rowClassName, tick: false });
  // With a mouse a row still opens while picking; on a phone the tap ticks it.
  latest.current = { getId, onOpen, rowClassName, tick: phone && picker && picking };

  // The header reflects a sort click at once; reordering the rows follows without blocking that paint.
  const rowSort = useDeferredValue(sort);
  const ordered = useMemo(() => {
    let out = applyFilters(search ? rows.filter(search) : rows, columns, filters);
    if (rowSort) {
      const col = columns.find((c) => c.id === rowSort.id);
      if (col?.sort) {
        const get = col.sort;
        const keyed = out.map((r) => [r, get(r)] as const);
        keyed.sort((a, b) => {
          const x = a[1];
          const y = b[1];
          if (x == null && y == null) return 0;
          if (x == null) return 1;
          if (y == null) return -1;
          const cmp = typeof x === "number" && typeof y === "number" ? x - y : collator.compare(String(x), String(y));
          return rowSort.desc ? -cmp : cmp;
        });
        out = keyed.map((k) => k[0]);
      }
    }
    if (groups) {
      const rank = new Map(groups.order.map((k, i) => [k, i] as const));
      const first = new Map<string, number>();
      const keyOf = out.map((r) => {
        const k = groups.key(r);
        if (!first.has(k)) first.set(k, first.size);
        return k;
      });
      const pos = (k: string) => rank.get(k) ?? groups.order.length + (first.get(k) ?? 0);
      out = out.map((r, i) => [r, pos(keyOf[i]!), i] as const).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map((x) => x[0]);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, columns, filters, rowSort, search, groups?.key, groups?.order]);
  /** What is on screen: the ordered rows minus those in collapsed sections. */
  const visible = useMemo(() => (groups && groups.collapsed.size ? ordered.filter((r) => !groups.collapsed.has(groups.key(r))) : ordered), [ordered, groups]);
  /** The ordered rows cut into sections (only with `groups`). */
  const sections = useMemo(() => {
    if (!groups) return null;
    const out: { key: string; rows: T[] }[] = [];
    for (const r of ordered) {
      const k = groups.key(r);
      const last = out[out.length - 1];
      if (last && last.key === k) last.rows.push(r);
      else out.push({ key: k, rows: [r] });
    }
    return out;
  }, [ordered, groups]);
  const wallParts = useMemo(() => (wallOn && !loading ? (wall?.sections?.(visible, rowSort) ?? null) : null), [wallOn, loading, wall, visible, rowSort]);
  const cardWidth = wallOn ? wall?.cardWidth?.(visible.length) : undefined;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const windowed = virtual != null && !groups && !expanded && !loading && !galleryOn && !(phone && card != null) && visible.length > 50;
  const virt = useVirtualizer({
    count: windowed ? visible.length : 0,
    getScrollElement: () => wrapRef.current,
    estimateSize: () => virtual?.row ?? 48,
    overscan: 5,
    scrollMargin: virtual?.head ?? 0,
    scrollPaddingStart: virtual?.head ?? 0,
  });
  const virtRef = useRef(virt);
  virtRef.current = virt;

  // Keep selection to rows that still exist.
  useEffect(() => {
    setSelectedIds((s) => {
      if (s.size === 0) return s;
      const ids = new Set(rows.map(latest.current.getId));
      const next = new Set([...s].filter((id) => ids.has(id)));
      return next.size === s.size ? s : next;
    });
  }, [rows]);

  useEffect(() => {
    if (active >= visible.length) setActive(visible.length - 1);
  }, [visible.length, active]);

  // Arrow keys keep the keyboard row in view (the sticky header is allowed for with scroll-padding).
  useEffect(() => {
    if (!scrollToActive.current) return;
    scrollToActive.current = false;
    if (windowed) virtRef.current.scrollToIndex(active, { align: "auto" });
    else wrapRef.current?.querySelector<HTMLElement>("tbody tr.is-kb")?.scrollIntoView({ block: "nearest" });
  }, [active, windowed]);

  const selected = useMemo(() => (selectedIds.size === 0 ? [] : rows.filter((r) => selectedIds.has(latest.current.getId(r)))), [rows, selectedIds]);
  const onToggle = useCallback(
    (id: number | string) =>
      setSelectedIds((s) => {
        const n = new Set(s);
        if (n.has(id)) n.delete(id);
        else n.add(id);
        return n;
      }),
    [],
  );
  const allVisibleSelected = ordered.length > 0 && ordered.every((r) => selectedIds.has(getId(r)));
  const someSelected = selectedIds.size > 0 && !allVisibleSelected;
  const toggleAll = () =>
    setSelectedIds((s) => {
      const n = new Set(s);
      if (allVisibleSelected) ordered.forEach((r) => n.delete(getId(r)));
      else ordered.forEach((r) => n.add(getId(r)));
      return n;
    });

  const { prefs, setPrefs, applied } = useColumnPrefs(tableId, columns, defaultHidden);
  const shownColumns = useMemo(() => (phone ? applied.filter((c) => !c.hideOnPhone) : applied), [applied, phone]);

  const { layout, drag, reset, onKeyDown: onResizeKey, report } = useColumnResize(wrapRef, shownColumns, prefs, setPrefs, { lead: checks ? 40 : 0, flexMin: phone ? 160 : 240, minWidth, view: viewWidth });
  // Phones show cards; a table without a `tableId` has nowhere to remember widths.
  const resizable = (c: Column<T>) => !phone && tableId != null && c.header !== "" && !isPinnedEnd(c);

  /** The columns as laid out, with the filler just before the row actions when one is needed. */
  const laid = useMemo<Column<T>[]>(() => {
    if (!layout.filler) return shownColumns;
    const at = shownColumns.findIndex(isPinnedEnd);
    return shownColumns.toSpliced(at < 0 ? shownColumns.length : at, 0, FILLER);
  }, [shownColumns, layout.filler]);
  const widthOf = new Map(layout.cols.map((c) => [c.id, c.width]));
  const pinned = shownColumns.find(isPinnedEnd);

  const metas = useMemo<Meta<T>[]>(() => {
    // Frozen columns come first; each one's offset is a CSS variable so a drag can move it without rendering rows.
    let frozen = 0;
    while (laid[frozen]?.frozen) frozen++;
    return laid.map((c, i) => ({
      id: c.id,
      cls: [c.align === "right" ? "n" : "", i < frozen ? "fz" : "", i === frozen - 1 ? "fz-last" : "", isPinnedEnd(c) ? "fzr" : "", c.className ?? ""].filter(Boolean).join(" "),
      style: i < frozen ? { left: `var(--fz-${i})` } : undefined,
      cell: c.cell,
    }));
  }, [laid]);

  const chips = Object.entries(filters)
    .filter(([, v]) => v.length)
    .map(([id, vals]) => {
      const col = columns.find((c) => c.id === id);
      if (!col) return null;
      return (
        <span className="fchip" key={id}>
          {facetName(col)}: <b>{vals.map((v) => (col.filter?.label ? col.filter.label(v) : v)).reduce<ReactNode[]>((acc, x, i) => (i ? [...acc, ", ", x] : [x]), [])}</b>
          <button aria-label={`Remove ${facetName(col)} filter`} onClick={() => setFilters((f) => ({ ...f, [id]: [] }))}>
            <Icon icon={X} size={13} />
          </button>
        </span>
      );
    });
  const searched = useMemo(() => (search ? rows.filter(search) : rows), [rows, search]);
  // A choice's count takes the search and the other columns' filters into account, never its own.
  const facets = useMemo(
    () => columns.filter((c) => c.filter).map((c) => ({ id: c.id, name: facetName(c), label: c.filter!.label, options: facetCounts(c, rows, applyFilters(searched, columns, filters, c.id), filters[c.id]) })),
    [columns, rows, searched, filters],
  );
  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);
  const setPicking = useCallback((on: boolean) => {
    setPickingState(on);
    if (!on) setSelectedIds(new Set());
  }, []);
  const setFilter = useCallback((id: string, values: string[]) => setFilters((f) => ({ ...f, [id]: values })), [setFilters]);
  const clearFilters = useCallback(() => setFilters({}), [setFilters]);
  const noMatches = (
    <NoMatches
      onClear={() => {
        onClear?.();
        setFilters({});
      }}
    />
  );
  const none = empty ?? noMatches;
  const exportCsv = () => downloadCsv(`${tableId}-${isoDay()}.csv`, csvText(shownColumns, ordered));
  const showColumns = !galleryOn && !cards && !custom;
  const canExport = !loading && ordered.length > 0;
  const tableTools = tableId ? (
    <TableTools columns={columns} prefs={prefs} setPrefs={setPrefs} defaultHidden={defaultHidden} showColumns={showColumns} onExport={exportCsv} canExport={canExport} />
  ) : null;
  const ctx: TableContext<T> = {
    tableTools,
    tools: tableId ? { columns, prefs, setPrefs, showColumns, exportCsv, canExport } : null,
    picking: picker && picking,
    setPicking,
    rows: ordered,
    selected,
    clearSelection,
    chips: chips.length ? <>{chips}</> : null,
    filtersActive: chips.length > 0,
    filters,
    setFilter,
    clearFilters,
    noMatches,
    sort,
    setSort,
    facets,
  };

  // A card row's title button.
  const open = useCallback((row: T) => (latest.current.tick ? onToggle(latest.current.getId(row)) : latest.current.onOpen?.(row)), [onToggle]);
  const onRowClick = useCallback((row: T, e: MouseEvent<HTMLElement>) => {
    setActive(visibleRef.current.indexOf(row));
    if ((e.target as HTMLElement).closest("button, a, input, select, label, .no-open")) return;
    if (latest.current.tick) return onToggle(latest.current.getId(row));
    latest.current.onOpen?.(row);
  }, [onToggle]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (t.closest("input, select, textarea, button, a, [role=separator]") && t !== wrapRef.current) return;
    const move = (d: number) => {
      e.preventDefault();
      scrollToActive.current = true;
      setActive((i) => Math.max(0, Math.min(visible.length - 1, (i < 0 ? -1 : i) + d)));
    };
    if (e.key === "ArrowDown" || e.key === "j") move(1);
    else if (e.key === "ArrowUp" || e.key === "k") move(-1);
    else if (e.key === "Home") move(-visible.length);
    else if (e.key === "End") move(visible.length);
    else if ((e.key === " " || e.key === "x") && selectable && visible[active]) {
      e.preventDefault();
      if (selectMode) setPickingState(true);
      onToggle(getId(visible[active]!));
    } else if (e.key === "Enter" && onOpen && visible[active]) {
      e.preventDefault();
      onOpen(visible[active]!);
    } else if (e.key === "Escape") {
      if (selectedIds.size) setSelectedIds(new Set());
      else if (selectMode && picking) setPickingState(false);
      else setActive(-1);
    }
  };

  const sortHeader = (c: Column<T>) => () =>
    setSort((s) => (s?.id !== c.id ? { id: c.id, desc: c.align === "right" } : s.desc === (c.align === "right") ? { id: c.id, desc: !s.desc } : undefined));

  const rowKey = (r: T) => latest.current.getId(r);
  const gidOf = (r: T) => gameId?.(r);
  const groupHead = (key: string, count: number, Tag: "th" | "div", span?: number) => {
    const shut = groups!.collapsed.has(key);
    const btn = (
      <button type="button" className="grp-btn" aria-expanded={!shut} onClick={() => groups!.onToggle(key)}>
        <Icon icon={ChevronDown} className="grp-chev" />
        <span className="grp-t">{groups!.label ? groups!.label(key) : key}</span>
        <span className="grp-n">{count}</span>
      </button>
    );
    return Tag === "th" ? (
      <tr className="grp" key={`g-${key}`}>
        <th colSpan={span} scope="colgroup">
          {btn}
        </th>
      </tr>
    ) : (
      <div className="grp gl-grp" key={`g-${key}`}>
        {btn}
      </div>
    );
  };
  const statusEl = loading ? <div className="status" /> : status ? <div className="status">{status(ctx)}</div> : null;
  const panelCls = `tpanel${fill && !cards && !(galleryOn && phone) && !(galleryOn && groups) ? " fill" : ""}${cards || (galleryOn && (phone || groups)) ? " cards" : ""}${loading ? " loading" : ""}`;
  const warm = onOpen != null;
  const rowCls = (r: T) => `${onOpen ? "clickable " : ""}${rowClassName?.(r) ?? ""}`.trim();

  const sortOptions = columns.filter((c) => c.sort).map((c) => ({ id: c.id, label: c.sortLabel ?? c.header, defaultDesc: c.align === "right" }));
  // In select mode Space and x still work on a card before "Select": they start picking.
  const cardKeys = selectMode
    ? {
        selectable,
        boxes: checks,
        onToggle: (id: number | string) => {
          setPickingState(true);
          onToggle(id);
        },
      }
    : { selectable: checks, onToggle };
  // A gallery card opens through a button, not the row click: while picking, it ticks too.
  const openCard = phone && picker && picking ? (row: T) => onToggle(getId(row)) : onOpen;
  const bar = selectMode && !picking ? null : (
    <div className={`cl-bar gl-bar${picker && picking ? " picking" : ""}`}>
      {checks ? (
        <label className="cr-chk">
          <input
            type="checkbox"
            className="cb"
            aria-label="Select all shown rows"
            checked={allVisibleSelected}
            ref={(el) => {
              if (el) el.indeterminate = someSelected;
            }}
            onChange={toggleAll}
          />
        </label>
      ) : null}
      {picker ? (
        <button
          type="button"
          className="btn cl-select"
          aria-label={picking ? "Done selecting" : undefined}
          onClick={() => setPicking(!picking)}
        >
          {picking ? "Done" : "Select"}
        </button>
      ) : null}
      {selectMode ? null : <SortControl options={sortOptions} sort={sort} onChange={setSort} />}
      {selectMode ? null : barEnd}
    </div>
  );

  if (custom) {
    return (
      <>
        {toolbar ? toolbar(ctx) : null}
        {custom(ctx)}
        {after ? after(ctx) : null}
      </>
    );
  }

  if (galleryOn || cards) {
    return (
      <>
        {toolbar ? toolbar(ctx) : null}
        <div className={panelCls}>
          {bar}
          {wallParts?.length ? (
            <div className="gl-groups">
              {wallParts.map((sec) => (
                <section key={sec.key} className="gl-sec" aria-label={sec.label}>
                  {sec.heading}
                  <Gallery<T> {...cardCfg!} minCardWidth={cardWidth} gameId={gameId} items={sec.rows} getId={getId} label={`${label}: ${sec.label}`} onOpen={openCard} {...cardKeys} selectedIds={selectedIds} scroll="page" />
                </section>
              ))}
            </div>
          ) : galleryOn && !wallOn && sections ? (
            <div className="gl-groups">
              {loading
                ? null
                : sections.length === 0
                  ? <div className="gl-empty">{none}</div>
                  : sections.map((sec) => (
                      <section key={sec.key} className="gl-sec" aria-label={String(sec.key)}>
                        {groupHead(sec.key, sec.rows.length, "div")}
                        {groups!.collapsed.has(sec.key) ? null : (
                          <Gallery<T> {...cardCfg!} gameId={gameId} items={sec.rows} getId={getId} label={`${label}: ${sec.key}`} onOpen={openCard} {...cardKeys} selectedIds={selectedIds} scroll="page" />
                        )}
                      </section>
                    ))}
              {loading ? <Gallery<T> {...cardCfg!} gameId={gameId} items={[]} getId={getId} label={label} loading skeletonCount={Math.min(skeletonRows, 24)} scroll="page" /> : null}
            </div>
          ) : galleryOn ? (
            <Gallery<T>
              {...cardCfg!}
              {...(cardWidth ? { minCardWidth: cardWidth } : null)}
              gameId={gameId}
              items={visible}
              getId={getId}
              label={label}
              onOpen={openCard}
              {...cardKeys}
              selectedIds={selectedIds}
              loading={loading}
              skeletonCount={Math.min(skeletonRows, 24)}
              empty={none}
              scroll={fill && !phone ? "self" : "page"}
            />
          ) : (
            <ul className="cl" aria-label={label}>
              {loading
                ? Array.from({ length: Math.min(skeletonRows, 12) }, (_, i) => (
                    <li className="cr skr" key={i} aria-hidden="true">
                      <span className="skel sk-art" />
                      <span className="sk-lines">
                        <span className="skel" style={{ width: `${60 - (i % 3) * 10}%` }} />
                        <span className="skel" style={{ width: "40%" }} />
                      </span>
                    </li>
                  ))
                : ordered.length === 0
                  ? <li className="cl-empty">{none}</li>
                  : visible.map((r) => {
                      const id = rowKey(r);
                      return <CardRow<T> key={id} r={r} id={id} isSel={selectedIds.has(id)} selectable={checks} card={card!} className={rowCls(r)} onToggle={onToggle} onRowClick={onRowClick} open={open} warm={warm} gid={gidOf(r)} swipe={swipe} />;
                    })}
            </ul>
          )}
          {statusEl}
        </div>
        {after ? after(ctx) : null}
      </>
    );
  }

  const dens = density ?? (roomy ? "comfortable" : undefined);
  const span = laid.length + (checks ? 1 : 0);
  // Never squeeze the title below a readable width: the table scrolls sideways instead (see tableLayout).
  const tableStyle = { minWidth: layout.minWidth, ...Object.fromEntries(layout.lefts.map((x, i) => [`--fz-${i}`, `${x}px`])) } as CSSProperties;
  return (
    <>
      {toolbar ? toolbar(ctx) : null}
      <div className={panelCls}>
        <div className={`tw-box${moreRight ? " more-r" : ""}${pinned ? " pinned" : ""}`}>
        <div
          ref={wrapRef}
          className={`tw${scrolled ? " scrolled" : ""}`}
          tabIndex={0}
          role="region"
          aria-label={`${label}. Arrow keys or j and k move${selectable ? ", space selects" : ""}${onOpen ? ", Enter opens" : ""}.`}
          aria-busy={loading || undefined}
          style={pinned ? { scrollPaddingRight: pinned.width } : undefined}
          onKeyDown={onKeyDown}
          onScroll={(e) => {
            const el = e.target as HTMLElement;
            const s = el.scrollLeft > 0;
            setScrolled((v) => (v === s ? v : s));
            const m = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
            setMoreRight((v) => (v === m ? v : m));
          }}
        >
          <table className={`sheet${dens === "comfortable" ? " roomy" : ""}${dens === "compact" ? " compact" : ""}`} style={tableStyle} aria-rowcount={loading ? undefined : visible.length}>
            <colgroup>
              {checks ? <col style={{ width: 40 }} /> : null}
              {laid.map((c) => (
                <col key={c.id} data-col={c.id} style={widthOf.get(c.id) ? { width: widthOf.get(c.id) } : undefined} />
              ))}
            </colgroup>
            <thead>
              <tr>
                {checks ? (
                  <th className="fz c0" style={C0_STYLE}>
                    <input
                      type="checkbox"
                      className="cb"
                      aria-label="Select all shown rows"
                      checked={allVisibleSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = someSelected;
                      }}
                      onChange={toggleAll}
                    />
                  </th>
                ) : null}
                {laid.map((c, i) => {
                  if (c.id === FILLER.id) return <th key={c.id} aria-hidden="true" />;
                  const sorted = sort?.id === c.id ? (sort.desc ? "descending" : "ascending") : undefined;
                  const fOn = (filters[c.id]?.length ?? 0) > 0;
                  const m = metas[i]!;
                  const sizing = resizable(c);
                  const next = laid[i + 1];
                  const prev = laid[i - 1];
                  // A handle is its own edge plus a strip of the next header; before the pinned or filler column it is all its own.
                  const wide = !next || isPinnedEnd(next) || next.id === FILLER.id;
                  return (
                    <th key={c.id} data-col={c.id} className={m.cls} style={m.style} aria-sort={sorted ?? (c.sort ? "none" : undefined)} aria-label={sizing ? c.header : undefined} scope="col">
                      <div className={`th-in${c.align === "right" ? " n" : ""}`}>
                        {c.sort ? (
                          <button className="sort" onClick={sortHeader(c)}>
                            {c.header}
                            <span className="ar" aria-hidden>
                              {sorted === "ascending" ? "↑" : sorted === "descending" ? "↓" : ""}
                            </span>
                          </button>
                        ) : (
                          <span style={{ padding: "0 5px" }}>{c.header}</span>
                        )}
                        {c.filter ? (
                          <button className={`funnel${fOn ? " on" : ""}`} aria-label={`Filter ${facetName(c)}`} aria-haspopup="menu" onClick={(e) => setMenu({ col: c, anchor: e.currentTarget })}>
                            <Icon icon={Filter} />
                          </button>
                        ) : null}
                      </div>
                      {sizing ? (
                        <span
                          className={`col-rz${wide ? " wide" : ""}`}
                          role="separator"
                          aria-orientation="vertical"
                          aria-label={`Resize ${c.header}`}
                          title="Drag to resize, double-click to reset"
                          tabIndex={0}
                          data-col={c.id}
                          onPointerDown={drag(c)}
                          onDoubleClick={() => reset(c)}
                          onKeyDown={onResizeKey(c)}
                          onFocus={(e) => report(e.currentTarget)}
                        />
                      ) : null}
                      {prev && resizable(prev) && !isPinnedEnd(c) ? <span className="col-rz tail" aria-hidden="true" onPointerDown={drag(prev)} onDoubleClick={() => reset(prev)} /> : null}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                Array.from({ length: skeletonRows }, (_, i) => (
                  <tr className="skr" key={i} aria-hidden="true">
                    {checks ? <td className="fz c0" style={C0_STYLE} /> : null}
                    {laid.map((c, j) => (
                      <td key={c.id} className={metas[j]!.cls} style={metas[j]!.style}>
                        {j === 0 && skeletonArt ? (
                          <span className="ttl">
                            <span className="skel" style={{ width: skeletonArt, aspectRatio: "460 / 215", flex: "none" }} />
                            <span className="skel" style={{ height: 12, width: `${55 - (i % 4) * 8}%` }} />
                          </span>
                        ) : c.header ? (
                          <span className="skel" style={{ height: 12, width: c.width ? Math.max(24, c.width - 36) : "50%", display: "inline-block", verticalAlign: "middle" }} />
                        ) : null}
                      </td>
                    ))}
                  </tr>
                ))
              ) : ordered.length === 0 ? (
                <tr className="empty-row">
                  <td colSpan={span}>{none}</td>
                </tr>
              ) : (
                (() => {
                  const rowOf = (r: T, i: number, ri?: number): ReactNode[] => {
                    const id = rowKey(r);
                    const node = <Row<T> key={id} r={r} id={id} ri={ri} isSel={selectedIds.has(id)} isActive={i === active} selectable={checks} metas={metas} className={rowCls(r)} onToggle={onToggle} onRowClick={onRowClick} warm={warm} gid={gidOf(r)} />;
                    const more = expanded?.(r);
                    return more ? [node, <tr className="xrow" key={`x-${id}`}><td colSpan={span}>{more}</td></tr>] : [node];
                  };
                  if (sections) {
                    const out: ReactNode[] = [];
                    let at = 0;
                    for (const sec of sections) {
                      out.push(groupHead(sec.key, sec.rows.length, "th", span));
                      if (groups!.collapsed.has(sec.key)) continue;
                      for (const r of sec.rows) out.push(...rowOf(r, at++));
                    }
                    return out;
                  }
                  if (expanded) return visible.flatMap((r, i) => rowOf(r, i));
                  const items = windowed ? virt.getVirtualItems() : null;
                  const from = items?.[0]?.index ?? 0;
                  const to = items ? (items[items.length - 1]?.index ?? -1) + 1 : visible.length;
                  const top = items ? from * virtual!.row : 0;
                  const bottom = items ? (visible.length - to) * virtual!.row : 0;
                  const out: ReactNode[] = [];
                  if (top > 0) out.push(<tr className="vs" key="vs-top" aria-hidden="true"><td colSpan={span} style={{ height: top }} /></tr>);
                  for (let i = from; i < to; i++) {
                    const r = visible[i]!;
                    const id = rowKey(r);
                    out.push(<Row<T> key={id} r={r} id={id} ri={windowed ? i + 2 : undefined} isSel={selectedIds.has(id)} isActive={i === active} selectable={checks} metas={metas} className={rowCls(r)} onToggle={onToggle} onRowClick={onRowClick} warm={warm} gid={gidOf(r)} />);
                  }
                  if (bottom > 0) out.push(<tr className="vs" key="vs-bottom" aria-hidden="true"><td colSpan={span} style={{ height: bottom }} /></tr>);
                  return out;
                })()
              )}
            </tbody>
          </table>
        </div>
        </div>
        {statusEl}
      </div>
      {after ? after(ctx) : null}
      {menu ? (
        <FilterMenu
          col={menu.col}
          anchor={menu.anchor}
          options={facets.find((f) => f.id === menu.col.id)?.options ?? []}
          value={filters[menu.col.id] ?? []}
          onChange={(v) => setFilters((f) => ({ ...f, [menu.col.id]: v }))}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </>
  );
}

function FilterMenu<T>({
  col,
  anchor,
  options,
  value,
  onChange,
  onClose,
}: {
  col: Column<T>;
  anchor: HTMLElement;
  options: [value: string, count: number][];
  value: string[];
  onChange: (v: string[]) => void;
  onClose: () => void;
}) {
  return (
    <Menu anchor={anchor} open onClose={onClose} label={`Filter ${facetName(col)}`}>
      <div className="mh">Show {facetName(col).toLowerCase()}</div>
      <div style={{ maxHeight: 300, overflow: "auto" }}>
        {options.map(([v, n]) => (
          <label key={v} className={`opt${n === 0 ? " is-zero" : ""}`}>
            <input type="checkbox" className="cb" checked={value.includes(v)} onChange={(e) => onChange(e.target.checked ? [...value, v] : value.filter((x) => x !== v))} />
            {col.filter!.label ? col.filter!.label(v) : v}
            <span className="ct2">{n}</span>
          </label>
        ))}
      </div>
      <div className="mf">
        <button className="btn ghost" onClick={() => onChange([])} disabled={!value.length}>
          Clear
        </button>
        <button className="btn" onClick={onClose}>
          Done
        </button>
      </div>
    </Menu>
  );
}

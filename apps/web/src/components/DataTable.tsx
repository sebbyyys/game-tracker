import { Filter, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { Menu } from "./Menu.tsx";
import { Icon } from "./ui.tsx";
import { usePhone } from "../lib/use-media.ts";

/**
 * The one table component every section uses (direction D "sheet" table):
 * sticky header, frozen leading columns, click-to-sort, funnel filters per column with removable chips,
 * multi-select with Space/x, ↑/↓/j/k keyboard movement, Enter or click opens a row, Esc clears,
 * and a status line (row count, selection, sums).
 */
export interface Column<T> {
  id: string;
  header: string;
  /** Cell content. */
  cell: (row: T) => ReactNode;
  /** Value used for sorting; null/undefined sort last. Omit to make the column unsortable. */
  sort?: (row: T) => number | string | null | undefined;
  /** Facet filter: each row's value(s); the menu lists distinct values with counts. */
  filter?: {
    value: (row: T) => string | string[];
    label?: (v: string) => ReactNode;
    order?: string[];
    /** Name used in the menu and chip when it differs from the column header (e.g. a Type facet on the Title column). */
    name?: string;
  };
  width?: number;
  align?: "right";
  /** Frozen at the left while scrolling sideways (needs width). Frozen columns must come first. */
  frozen?: boolean;
  /** Hidden below 760px. */
  hideOnPhone?: boolean;
  className?: string;
}

export interface SortState {
  id: string;
  desc: boolean;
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
  /** Facet columns with their distinct values and counts, for building filter UI outside the header (phone sheet). */
  facets: { id: string; name: string; label?: (v: string) => ReactNode; options: [value: string, count: number][] }[];
}

/** Distinct facet values with counts, in the column's order (or natural order). */
function facetCounts<T>(col: Column<T>, rows: T[]): [string, number][] {
  const m = new Map<string, number>();
  for (const r of rows) {
    const v = col.filter!.value(r);
    for (const x of Array.isArray(v) ? v : [v]) m.set(x, (m.get(x) ?? 0) + 1);
  }
  const order = col.filter!.order;
  return [...m.entries()].sort((a, b) =>
    order ? (order.indexOf(a[0]) + 1 || 999) - (order.indexOf(b[0]) + 1 || 999) : a[0].localeCompare(b[0], "en-GB", { numeric: true }),
  );
}

const facetName = <T,>(col: Column<T>) => col.filter?.name ?? col.header;

export function DataTable<T>({
  rows,
  columns,
  getId,
  label,
  selectable = false,
  onOpen,
  initialSort,
  roomy = false,
  minWidth = 900,
  empty,
  toolbar,
  status,
  after,
  fill = true,
  rowClassName,
  search,
}: {
  rows: T[];
  columns: Column<T>[];
  getId: (row: T) => number | string;
  label: string;
  selectable?: boolean;
  onOpen?: (row: T) => void;
  initialSort?: SortState;
  roomy?: boolean;
  minWidth?: number;
  empty?: ReactNode;
  toolbar?: (ctx: TableContext<T>) => ReactNode;
  status?: (ctx: TableContext<T>) => ReactNode;
  /** Rendered after the table with the same context (e.g. a filter sheet). */
  after?: (ctx: TableContext<T>) => ReactNode;
  /** Fill the remaining viewport height with internal scrolling (sticky header). */
  fill?: boolean;
  rowClassName?: (row: T) => string | undefined;
  /** Text filter applied before facets (e.g. a title search box owned by the page). */
  search?: (row: T) => boolean;
}) {
  const [sort, setSort] = useState<SortState | undefined>(initialSort);
  const [filters, setFilters] = useState<Record<string, string[]>>({});
  const [selectedIds, setSelectedIds] = useState<Set<number | string>>(new Set());
  const [active, setActive] = useState(-1);
  const [menu, setMenu] = useState<{ col: Column<T>; anchor: HTMLElement } | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const visible = useMemo(() => {
    let out = search ? rows.filter(search) : rows;
    for (const [id, vals] of Object.entries(filters)) {
      const col = columns.find((c) => c.id === id);
      if (!col?.filter || vals.length === 0) continue;
      out = out.filter((r) => {
        const v = col.filter!.value(r);
        return Array.isArray(v) ? v.some((x) => vals.includes(x)) : vals.includes(v);
      });
    }
    if (sort) {
      const col = columns.find((c) => c.id === sort.id);
      if (col?.sort) {
        const get = col.sort;
        out = [...out].sort((a, b) => {
          const x = get(a);
          const y = get(b);
          if (x == null && y == null) return 0;
          if (x == null) return 1;
          if (y == null) return -1;
          const cmp = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "en-GB", { numeric: true });
          return sort.desc ? -cmp : cmp;
        });
      }
    }
    return out;
  }, [rows, columns, filters, sort, search]);

  // Keep selection to rows that still exist.
  useEffect(() => {
    setSelectedIds((s) => {
      const ids = new Set(rows.map(getId));
      const next = new Set([...s].filter((id) => ids.has(id)));
      return next.size === s.size ? s : next;
    });
  }, [rows, getId]);

  useEffect(() => {
    if (active >= visible.length) setActive(visible.length - 1);
  }, [visible.length, active]);

  const selected = useMemo(() => rows.filter((r) => selectedIds.has(getId(r))), [rows, selectedIds, getId]);
  const toggle = (row: T) =>
    setSelectedIds((s) => {
      const n = new Set(s);
      const id = getId(row);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allVisibleSelected = visible.length > 0 && visible.every((r) => selectedIds.has(getId(r)));
  const someSelected = selectedIds.size > 0 && !allVisibleSelected;

  // Left offsets for frozen columns.
  const leftOf = useMemo(() => {
    const m = new Map<string, number>();
    let x = selectable ? 40 : 0;
    for (const c of columns) {
      if (!c.frozen) break;
      m.set(c.id, x);
      x += c.width ?? 120;
    }
    return m;
  }, [columns, selectable]);
  const lastFrozen = [...leftOf.keys()].pop();

  const chips = Object.entries(filters)
    .filter(([, v]) => v.length)
    .map(([id, vals]) => {
      const col = columns.find((c) => c.id === id)!;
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
  const ctx: TableContext<T> = {
    rows: visible,
    selected,
    clearSelection: () => setSelectedIds(new Set()),
    chips: chips.length ? <>{chips}</> : null,
    filtersActive: chips.length > 0,
    filters,
    setFilter: (id, values) => setFilters((f) => ({ ...f, [id]: values })),
    facets: columns
      .filter((c) => c.filter)
      .map((c) => ({ id: c.id, name: facetName(c), label: c.filter!.label, options: facetCounts(c, searched) })),
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (t.closest("input, select, textarea, button, a") && t !== wrapRef.current) return;
    const move = (d: number) => {
      e.preventDefault();
      setActive((i) => {
        const n = Math.max(0, Math.min(visible.length - 1, (i < 0 ? -1 : i) + d));
        wrapRef.current?.querySelector<HTMLElement>(`tbody tr[data-i="${n}"]`)?.scrollIntoView({ block: "nearest" });
        return n;
      });
    };
    if (e.key === "ArrowDown" || e.key === "j") move(1);
    else if (e.key === "ArrowUp" || e.key === "k") move(-1);
    else if (e.key === "Home") move(-visible.length);
    else if (e.key === "End") move(visible.length);
    else if ((e.key === " " || e.key === "x") && selectable && visible[active]) {
      e.preventDefault();
      toggle(visible[active]);
    } else if (e.key === "Enter" && onOpen && visible[active]) {
      e.preventDefault();
      onOpen(visible[active]);
    } else if (e.key === "Escape") {
      if (selectedIds.size) setSelectedIds(new Set());
      else setActive(-1);
    }
  };

  // Never squeeze a column without a fixed width (e.g. Title) below a readable width: the table scrolls sideways instead.
  const phone = usePhone();
  const tableMin = useMemo(() => {
    const shown = columns.filter((c) => !(phone && c.hideOnPhone));
    const fixed = shown.reduce((s, c) => s + (c.width ?? 0), selectable ? 40 : 0);
    const autos = shown.filter((c) => c.width == null).length;
    return Math.max(minWidth, fixed + autos * (phone ? 160 : 220));
  }, [columns, phone, selectable, minWidth]);

  const thStyle = (c: Column<T>): CSSProperties | undefined => (leftOf.has(c.id) ? { left: leftOf.get(c.id) } : undefined);
  const cls = (c: Column<T>, extra = "") =>
    [c.align === "right" ? "n" : "", leftOf.has(c.id) ? "fz" : "", c.id === lastFrozen ? "fz-last" : "", c.hideOnPhone ? "hide-sm" : "", c.className ?? "", extra]
      .filter(Boolean)
      .join(" ");

  return (
    <>
      {toolbar ? toolbar(ctx) : null}
      <div className={`tpanel${fill ? " fill" : ""}`}>
        <div
          ref={wrapRef}
          className={`tw${scrolled ? " scrolled" : ""}`}
          tabIndex={0}
          role="region"
          aria-label={`${label}. Arrow keys or j and k move${selectable ? ", space selects" : ""}${onOpen ? ", Enter opens" : ""}.`}
          onKeyDown={onKeyDown}
          onScroll={(e) => setScrolled((e.target as HTMLElement).scrollLeft > 0)}
        >
          <table className={`sheet${roomy ? " roomy" : ""}`} style={{ minWidth: tableMin }} aria-rowcount={visible.length}>
            <colgroup>
              {selectable ? <col style={{ width: 40 }} /> : null}
              {columns.map((c) => (
                <col key={c.id} className={c.hideOnPhone ? "hide-sm" : undefined} style={c.width ? { width: c.width } : undefined} />
              ))}
            </colgroup>
            <thead>
              <tr>
                {selectable ? (
                  <th className="fz c0" style={{ left: 0 }}>
                    <input
                      type="checkbox"
                      className="cb"
                      aria-label="Select all shown rows"
                      checked={allVisibleSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = someSelected;
                      }}
                      onChange={() =>
                        setSelectedIds((s) => {
                          const n = new Set(s);
                          if (allVisibleSelected) visible.forEach((r) => n.delete(getId(r)));
                          else visible.forEach((r) => n.add(getId(r)));
                          return n;
                        })
                      }
                    />
                  </th>
                ) : null}
                {columns.map((c) => {
                  const sorted = sort?.id === c.id ? (sort.desc ? "descending" : "ascending") : undefined;
                  const fOn = (filters[c.id]?.length ?? 0) > 0;
                  return (
                    <th key={c.id} className={cls(c)} style={thStyle(c)} aria-sort={sorted ?? (c.sort ? "none" : undefined)} scope="col">
                      <div className={`th-in${c.align === "right" ? " n" : ""}`}>
                        {c.sort ? (
                          <button
                            className="sort"
                            onClick={() =>
                              setSort((s) => (s?.id !== c.id ? { id: c.id, desc: c.align === "right" } : s.desc === (c.align === "right") ? { id: c.id, desc: !s.desc } : undefined))
                            }
                          >
                            {c.header}
                            <span className="ar" aria-hidden>
                              {sorted === "ascending" ? "↑" : sorted === "descending" ? "↓" : ""}
                            </span>
                          </button>
                        ) : (
                          <span style={{ padding: "0 5px" }}>{c.header}</span>
                        )}
                        {c.filter ? (
                          <button
                            className={`funnel${fOn ? " on" : ""}`}
                            aria-label={`Filter ${facetName(c)}`}
                            aria-haspopup="menu"
                            onClick={(e) => setMenu({ col: c, anchor: e.currentTarget })}
                          >
                            <Icon icon={Filter} />
                          </button>
                        ) : null}
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 ? (
                <tr className="empty-row">
                  <td colSpan={columns.length + (selectable ? 1 : 0)}>{empty ?? "Nothing matches these filters."}</td>
                </tr>
              ) : (
                visible.map((r, i) => {
                  const id = getId(r);
                  const isSel = selectedIds.has(id);
                  return (
                    <tr
                      key={id}
                      data-i={i}
                      className={[isSel ? "sel" : "", i === active ? "kb" : "", onOpen ? "clickable" : "", rowClassName?.(r) ?? ""].filter(Boolean).join(" ")}
                      aria-selected={selectable ? isSel : undefined}
                      onClick={(e) => {
                        setActive(i);
                        if ((e.target as HTMLElement).closest("button, a, input, select, label, .no-open")) return;
                        onOpen?.(r);
                      }}
                    >
                      {selectable ? (
                        <td className="fz c0" style={{ left: 0 }}>
                          <input type="checkbox" className="cb" checked={isSel} onChange={() => toggle(r)} aria-label="Select row" />
                        </td>
                      ) : null}
                      {columns.map((c) => (
                        <td key={c.id} className={cls(c)} style={thStyle(c)}>
                          {c.cell(r)}
                        </td>
                      ))}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        {status ? <div className="status">{status(ctx)}</div> : null}
      </div>
      {after ? after(ctx) : null}
      {menu ? (
        <FilterMenu
          col={menu.col}
          anchor={menu.anchor}
          rows={searched}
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
  rows,
  value,
  onChange,
  onClose,
}: {
  col: Column<T>;
  anchor: HTMLElement;
  rows: T[];
  value: string[];
  onChange: (v: string[]) => void;
  onClose: () => void;
}) {
  const counts = useMemo(() => facetCounts(col, rows), [rows, col]);
  return (
    <Menu anchor={anchor} open onClose={onClose} label={`Filter ${facetName(col)}`}>
      <div className="mh">Show {facetName(col).toLowerCase()}</div>
      <div style={{ maxHeight: 300, overflow: "auto" }}>
        {counts.map(([v, n]) => (
          <label key={v} className="opt">
            <input
              type="checkbox"
              className="cb"
              checked={value.includes(v)}
              onChange={(e) => onChange(e.target.checked ? [...value, v] : value.filter((x) => x !== v))}
            />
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

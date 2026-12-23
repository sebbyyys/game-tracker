import { useLayoutEffect, useMemo, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { flushSync } from "react-dom";
import type { ColumnPrefs } from "./columnPrefs.ts";
import { clampWidth, flexCap, resizeColumn, tableLayout, widthLimits, type SizedColumn, type TableLayout } from "./columnWidths.ts";

const STEP = 8;

interface Options {
  lead: number;
  flexMin: number;
  minWidth: number;
  view?: number;
}

/**
 * Column widths for one table and the handlers of its resize handles. While dragging, the widths are written straight to the
 * `<col>` elements and the table, so no row renders per pointer move; the result is saved once, on release.
 */
export function useColumnResize(wrap: RefObject<HTMLDivElement | null>, columns: SizedColumn[], prefs: ColumnPrefs, setPrefs: (p: ColumnPrefs) => void, { lead, flexMin, minWidth, view }: Options) {
  // Dragging the title turns it from flexible into sized, which needs the filler column: one render before the DOM writes.
  const [draft, setDraft] = useState<ColumnPrefs | null>(null);
  const options = { lead, flexMin, minWidth, view };
  const shown = draft ?? prefs;
  const layout = useMemo(() => tableLayout(columns, shown, { lead, flexMin, minWidth, view }), [columns, shown, lead, flexMin, minWidth, view]);
  const flex = columns.find((c) => c.width == null);

  const head = (id: string) => wrap.current?.querySelector<HTMLElement>(`thead th[data-col="${id}"]`) ?? null;

  /** The static limits, raised so the header's own words and filter button still fit. */
  const limits = (c: SizedColumn) => {
    const { min, max } = widthLimits(c);
    const parts = [...(head(c.id)?.querySelectorAll<HTMLElement>(".th-in > *") ?? [])];
    // 2px between the parts, the header's padding and a little air.
    const need = parts.reduce((s, el) => s + el.offsetWidth + 4, 10);
    const low = Math.min(c.width ?? Infinity, Math.max(min, need));
    return { min: low, max: Math.max(low, c.width == null ? Math.min(max, flexCap(columns, options)) : max) };
  };

  const paint = (l: TableLayout) => {
    const table = wrap.current?.querySelector("table");
    if (!table) return;
    table.style.minWidth = `${l.minWidth}px`;
    for (const { id, width } of l.cols) {
      const col = table.querySelector<HTMLElement>(`col[data-col="${id}"]`);
      if (col) col.style.width = width ? `${width}px` : "";
    }
    l.lefts.forEach((x, i) => table.style.setProperty(`--fz-${i}`, `${x}px`));
  };

  /** Scrolls so the column's right edge isn't under the pinned row actions. */
  const reveal = (c: SizedColumn) => {
    const box = wrap.current;
    const th = head(c.id);
    if (c.frozen || !box || !th) return;
    const pinned = box.querySelector<HTMLElement>("thead th.fzr")?.offsetWidth ?? 0;
    const hidden = th.getBoundingClientRect().right - (box.getBoundingClientRect().left + box.clientWidth - pinned);
    if (hidden > 0) box.scrollLeft += hidden;
  };

  const overflows = () => !!wrap.current && wrap.current.scrollWidth > wrap.current.clientWidth + 1;
  const flexNow = () => (flex ? { id: flex.id, width: head(flex.id)?.offsetWidth ?? flexMin } : undefined);
  /** The prefs as they look while column `id` is at `width`, with the flexible column held where it was. */
  const trying = (id: string, width: number | undefined, held: { id: string; width: number } | undefined): ColumnPrefs => resizeColumn(prefs, id, width, held, true);

  const save = (id: string, width: number | undefined, held: { id: string; width: number } | undefined) => {
    paint(tableLayout(columns, trying(id, width, held), options));
    const next = resizeColumn(prefs, id, width, held, overflows());
    flushSync(() => {
      setDraft(null);
      setPrefs(next);
    });
    // React only writes what differs from its last render, so put every width the drag touched where it now belongs.
    paint(tableLayout(columns, next, options));
  };

  const reset = (c: SizedColumn) => {
    if (prefs.widths?.[c.id] != null || (c.id === flex?.id && prefs.hold)) save(c.id, undefined, flexNow());
  };

  const drag = (c: SizedColumn) => (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || e.pointerType === "touch") return;
    e.preventDefault();
    e.stopPropagation();
    const handle = e.currentTarget;
    const th = head(c.id);
    if (!th) return;
    const from = th.offsetWidth;
    const x0 = e.clientX;
    const held = flexNow();
    const range = limits(c);
    let width = from;
    let moved = false;
    handle.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      if (!moved) {
        if (Math.abs(ev.clientX - x0) < 3) return;
        moved = true;
        th.classList.add("rz-on");
        document.documentElement.classList.add("col-resizing");
        if (c.id === flex?.id) flushSync(() => setDraft(trying(c.id, from, held)));
      }
      width = clampWidth(from + ev.clientX - x0, range);
      paint(tableLayout(columns, trying(c.id, width, held), options));
      if (width > from) reveal(c);
    };
    // Heard on the window, so the drag still ends if the handle leaves the page under it.
    const end = (commit: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", esc, true);
      th.classList.remove("rz-on");
      document.documentElement.classList.remove("col-resizing");
      if (!moved) return;
      if (commit) save(c.id, width, held);
      else {
        flushSync(() => setDraft(null));
        paint(tableLayout(columns, prefs, options));
      }
    };
    const up = () => end(true);
    const cancel = () => end(false);
    const esc = (ev: globalThis.KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      end(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", esc, true);
  };

  const onKeyDown = (c: SizedColumn) => (e: KeyboardEvent<HTMLElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const by = e.key === "ArrowLeft" ? -STEP : e.key === "ArrowRight" ? STEP : 0;
    if (!by && e.key !== "Home" && e.key !== "Enter") return;
    e.preventDefault();
    e.stopPropagation();
    if (!by) return reset(c);
    const from = head(c.id)?.offsetWidth;
    if (from == null) return;
    const width = clampWidth(from + by, limits(c));
    if (width === from) return;
    save(c.id, width, flexNow());
    if (by > 0) reveal(c);
  };

  /** A handle reports its column's width and limits, read from what is on screen. */
  const report = (el: HTMLElement) => {
    const c = columns.find((x) => x.id === el.dataset.col);
    const th = el.closest("th");
    if (!c || !th) return;
    const range = limits(c);
    el.setAttribute("aria-valuenow", String(th.offsetWidth));
    el.setAttribute("aria-valuemin", String(range.min));
    el.setAttribute("aria-valuemax", String(range.max));
  };
  // Only when the layout changes: scrolling a long list renders often. Focusing a handle reports it afresh.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => wrap.current?.querySelectorAll<HTMLElement>('[role="separator"][data-col]').forEach(report), [layout]);

  return { layout, drag, reset, onKeyDown, report };
}

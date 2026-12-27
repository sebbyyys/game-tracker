import { ArrowDown, ArrowUp, Columns3, Download, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Menu } from "../Menu.tsx";
import { Icon } from "../ui.tsx";
import { defaultPrefs, isFixedColumn, isDefaultPrefs, listForMenu, moveColumn, toggleColumn, type ColumnPrefs } from "./columnPrefs.ts";
import "../../styles/table-tools.css";

interface Col {
  id: string;
  header: string;
  frozen?: boolean;
}

/**
 * The "Columns" popover: a checkbox per column plus move up / down buttons, with the fixed columns (Title, frozen,
 * row actions) shown disabled. `columns` is everything the page defines; `prefs` is what the user chose.
 */
export function ColumnsMenu({ columns, prefs, setPrefs, defaultHidden, anchor, onClose }: { columns: Col[]; prefs: ColumnPrefs; setPrefs: (p: ColumnPrefs) => void; defaultHidden?: readonly string[]; anchor: HTMLElement; onClose: () => void }) {
  const fixed = columns.filter((c) => isFixedColumn(c) && c.header !== "");
  const movable = listForMenu(columns, prefs);
  const hidden = new Set(prefs.hidden);
  const refocus = useRef<string | null>(null);
  const body = useRef<HTMLDivElement>(null);
  // Start on the first column checkbox you can change.
  useEffect(() => {
    body.current?.querySelector<HTMLElement>("input:not(:disabled)")?.focus({ preventScroll: true });
  }, []);
  // Moving a row re-orders the DOM, which drops focus; put it back on the same button.
  useEffect(() => {
    if (!refocus.current) return;
    body.current?.querySelector<HTMLElement>(`[data-focus="${refocus.current}"]`)?.focus({ preventScroll: true });
    refocus.current = null;
  });
  const move = (id: string, dir: -1 | 1) => {
    const i = movable.findIndex((c) => c.id === id);
    const j = i + dir;
    // At either end the button is disabled, so land on the neighbour that takes its place.
    refocus.current = `${id}:${dir === -1 ? (j === 0 ? "down" : "up") : j === movable.length - 1 ? "up" : "down"}`;
    setPrefs(moveColumn(columns, prefs, id, dir));
  };
  return (
    <Menu anchor={anchor} open onClose={onClose} label="Choose columns">
      <div className="mh">Show columns</div>
      <div className="tt-list" ref={body}>
        {fixed.map((c) => (
          <label key={c.id} className="opt tt-row tt-fixed" title="Always shown">
            <input type="checkbox" className="cb" checked disabled aria-label={`${c.header} (always shown)`} />
            <span className="tt-name">{c.header}</span>
          </label>
        ))}
        {movable.map((c, i) => (
          <div key={c.id} className="tt-row">
            <label className="opt tt-lbl">
              <input type="checkbox" className="cb" checked={!hidden.has(c.id)} onChange={(e) => setPrefs(toggleColumn(prefs, c.id, e.target.checked))} />
              <span className="tt-name">{c.header}</span>
            </label>
            <button type="button" className="ibtn2" data-focus={`${c.id}:up`} aria-label={`Move ${c.header} up`} disabled={i === 0} onClick={() => move(c.id, -1)}>
              <Icon icon={ArrowUp} />
            </button>
            <button type="button" className="ibtn2" data-focus={`${c.id}:down`} aria-label={`Move ${c.header} down`} disabled={i === movable.length - 1} onClick={() => move(c.id, 1)}>
              <Icon icon={ArrowDown} />
            </button>
          </div>
        ))}
      </div>
      <div className="mf">
        <button type="button" className="btn ghost" disabled={isDefaultPrefs(prefs, defaultHidden)} onClick={() => setPrefs(defaultPrefs(defaultHidden))}>
          <Icon icon={RotateCcw} />
          Reset to default
        </button>
        <button type="button" className="btn" onClick={onClose}>
          Done
        </button>
      </div>
    </Menu>
  );
}

/** The Columns and Export CSV buttons a table page puts in its toolbar (DataTable hands this over as `ctx.tableTools`). */
export function TableTools({
  columns,
  prefs,
  setPrefs,
  defaultHidden,
  showColumns,
  onExport,
  canExport,
}: {
  columns: Col[];
  prefs: ColumnPrefs;
  setPrefs: (p: ColumnPrefs) => void;
  defaultHidden?: readonly string[];
  showColumns: boolean;
  onExport: () => void;
  canExport: boolean;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const changed = !isDefaultPrefs(prefs, defaultHidden);
  return (
    <span className="tt">
      {showColumns ? (
        <button type="button" className={`btn${changed ? " tt-on" : ""}`} aria-haspopup="menu" aria-expanded={anchor != null} onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}>
          <Icon icon={Columns3} />
          Columns
        </button>
      ) : null}
      <button type="button" className="btn" disabled={!canExport} onClick={onExport} title="Download the rows and columns shown as a CSV file">
        <Icon icon={Download} />
        Export CSV
      </button>
      {anchor ? <ColumnsMenu columns={columns} prefs={prefs} setPrefs={setPrefs} defaultHidden={defaultHidden} anchor={anchor} onClose={() => setAnchor(null)} /> : null}
    </span>
  );
}

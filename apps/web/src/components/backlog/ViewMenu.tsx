import { AlignJustify, Eye, StretchHorizontal } from "lucide-react";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { Dialog } from "../Dialog.tsx";
import { Menu } from "../Menu.tsx";
import { Icon } from "../ui.tsx";
import { ColumnsMenu } from "../table/TableTools.tsx";
import { SortControl } from "../views/SortControl.tsx";
import type { TableContext } from "../DataTable.tsx";
import type { Row } from "./cells.tsx";

export type Density = "comfortable" | "compact";

function DensityToggle({ density, setDensity }: { density: Density; setDensity: (d: Density) => void }) {
  const choices: [Density, string, typeof AlignJustify][] = [
    ["comfortable", "Comfortable", StretchHorizontal],
    ["compact", "Compact", AlignJustify],
  ];
  return (
    <div className="seg-ctl dens" role="group" aria-label="Row density">
      {choices.map(([d, label, icon]) => (
        <button key={d} type="button" aria-pressed={density === d} aria-label={`${label} rows`} onClick={() => setDensity(d)}>
          <Icon icon={icon} />
          {label}
        </button>
      ))}
    </div>
  );
}

/**
 * Everything about how the list looks and what you do with it: table, gallery or shelf, row height, sort, columns, saved
 * views, export and selecting. A menu on a wide screen, a sheet on a phone.
 */
export function ViewMenu({
  phone,
  ctx,
  viewSwitch,
  density,
  setDensity,
  defaultHidden,
  shelf,
  hasViews,
  onSaveView,
  onManageViews,
}: {
  phone: boolean;
  ctx: TableContext<Row>;
  viewSwitch: ReactNode;
  density: Density;
  setDensity: (d: Density) => void;
  defaultHidden: string[];
  /** Handheld's shelf has its own order buttons and nothing to select. */
  shelf: boolean;
  hasViews: boolean;
  onSaveView: () => void;
  onManageViews: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [columns, setColumns] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const closeColumns = useCallback(() => {
    setColumns(false);
    ref.current?.focus({ preventScroll: true });
  }, []);
  /** Shuts the menu first, with focus back on the button: a dialog opened next hands it back there. */
  const then = (run: () => void) => () => {
    ref.current?.focus({ preventScroll: true });
    setOpen(false);
    run();
  };
  const tools = ctx.tools;
  const item = (label: string, run: () => void) => (
    <button type="button" className="opt" onClick={then(run)}>
      {label}
    </button>
  );
  // The table itself is showing (not gallery, shelf or the phone's cards).
  const table = tools?.showColumns ?? false;
  // "Next" is the order the list starts in, so sorting by it ascending is no sort at all.
  const sort = ctx.sort?.id === "place" && !ctx.sort.desc ? undefined : ctx.sort;
  const sortable = (tools?.columns ?? []).filter((c) => c.sort && (c.id !== "place" || sort?.id === "place"));

  const body = (
    <div className="bx-view">
      <div className="mh">Show as</div>
      {viewSwitch}
      {table ? <DensityToggle density={density} setDensity={setDensity} /> : null}
      <SortControl options={sortable.map((c) => ({ id: c.id, label: c.sortLabel ?? c.header, defaultDesc: c.align === "right" }))} sort={sort} onChange={ctx.setSort} defaultLabel="Next" />
      {table ? item("Choose columns…", () => setColumns(true)) : null}
      <div className="mh">Saved views</div>
      {item("Save this view…", onSaveView)}
      {hasViews ? item("Rename or delete views…", onManageViews) : null}
      <div className="mh">Other</div>
      {tools?.canExport ? item("Export CSV", tools.exportCsv) : null}
      {shelf ? null : item("Select", () => ctx.setPicking(true))}
    </div>
  );

  return (
    <>
      <button ref={ref} type="button" className="btn bx-viewbtn" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon icon={Eye} />
        View
      </button>
      {phone ? (
        <Dialog
          open={open}
          onClose={close}
          title="View"
          footer={
            <button type="button" className="btn primary" onClick={close}>
              Done
            </button>
          }
        >
          {body}
        </Dialog>
      ) : (
        <Menu anchor={ref.current} open={open} onClose={close} label="View options" role="dialog">
          {body}
        </Menu>
      )}
      {columns && tools && ref.current ? <ColumnsMenu columns={tools.columns} prefs={tools.prefs} setPrefs={tools.setPrefs} defaultHidden={defaultHidden} anchor={ref.current} onClose={closeColumns} /> : null}
    </>
  );
}

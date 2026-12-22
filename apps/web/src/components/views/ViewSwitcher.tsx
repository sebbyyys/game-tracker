import { LayoutGrid, Library, LibraryBig, Rows3 } from "lucide-react";
import { Icon } from "../ui.tsx";
import type { ViewMode } from "./types.ts";
import "../../styles/views.css";

/** Segmented Table / Gallery switch, plus Wall where a page offers it (and Handheld's Shelf). Icons always, the words too above phone width. */
export function ViewSwitcher({ value, onChange, className = "", wall = false, shelf }: { value: ViewMode; onChange: (v: ViewMode) => void; className?: string; wall?: boolean; shelf?: { on: boolean; onPick: () => void } }) {
  const current = shelf?.on ? null : value;
  return (
    <div className={`seg-ctl vsw ${className}`} role="group" aria-label="View">
      {shelf ? (
        <button type="button" aria-pressed={shelf.on} aria-label="Shelf view" title="Shelf view" onClick={shelf.onPick}>
          <Icon icon={LibraryBig} />
          <span className="vsw-l">Shelf</span>
        </button>
      ) : null}
      <button type="button" aria-pressed={current === "table"} aria-label="Table view" title="Table view" onClick={() => onChange("table")}>
        <Icon icon={Rows3} />
        <span className="vsw-l">Table</span>
      </button>
      <button type="button" aria-pressed={current === "gallery"} aria-label="Gallery view" title="Gallery view" onClick={() => onChange("gallery")}>
        <Icon icon={LayoutGrid} />
        <span className="vsw-l">Gallery</span>
      </button>
      {wall ? (
        <button type="button" aria-pressed={current === "wall"} aria-label="Wall view" title="Wall view" onClick={() => onChange("wall")}>
          <Icon icon={Library} />
          <span className="vsw-l">Wall</span>
        </button>
      ) : null}
    </div>
  );
}

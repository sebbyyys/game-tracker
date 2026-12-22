import { LayoutGrid, Library, Rows3, type LucideIcon } from "lucide-react";
import { Icon } from "../ui.tsx";
import type { ViewMode } from "./types.ts";
import "../../styles/views.css";

/** Segmented Table / Gallery switch, plus Wall where a page offers it (and a look's own view, such as Handheld's shelf). Icons always, the words too above phone width. */
export function ViewSwitcher({ value, onChange, className = "", wall = false, own }: { value: ViewMode; onChange: (v: ViewMode) => void; className?: string; wall?: boolean; own?: { label: string; icon: LucideIcon; on: boolean; onPick: () => void } }) {
  const current = own?.on ? null : value;
  return (
    <div className={`seg-ctl vsw ${className}`} role="group" aria-label="View">
      {own ? (
        <button type="button" aria-pressed={own.on} aria-label={`${own.label} view`} title={`${own.label} view`} onClick={own.onPick}>
          <Icon icon={own.icon} />
          <span className="vsw-l">{own.label}</span>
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

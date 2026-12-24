import { GalleryThumbnails, LayoutGrid, Library, Rows3, type LucideIcon } from "lucide-react";
import { Icon } from "../ui.tsx";
import type { ViewMode } from "./types.ts";
import "../../styles/views.css";

export interface ViewChoice<V extends string> {
  id: V;
  label: string;
  icon: LucideIcon;
}

/**
 * Segmented Table / Gallery switch, plus Wall and Salon where a page offers them (and a look's own view, such as Handheld's
 * shelf). A page with other views passes them as `views`. Icons always, the words too above phone width.
 */
export function ViewSwitcher<V extends string = ViewMode>({ value, onChange, className = "", wall = false, salon = false, own, views }: { value: V; onChange: (v: V) => void; className?: string; wall?: boolean; salon?: boolean; own?: { label: string; icon: LucideIcon; on: boolean; onPick: () => void }; views?: readonly ViewChoice<V>[] }) {
  const current = own?.on ? null : value;
  const table: (ViewChoice<ViewMode> | false)[] = [
    salon && { id: "salon", label: "Salon", icon: GalleryThumbnails },
    { id: "table", label: "Table", icon: Rows3 },
    { id: "gallery", label: "Gallery", icon: LayoutGrid },
    wall && { id: "wall", label: "Wall", icon: Library },
  ];
  const choices = views ?? (table.filter(Boolean) as unknown as ViewChoice<V>[]);
  return (
    <div className={`seg-ctl vsw ${className}`} role="group" aria-label="View">
      {own ? (
        <button type="button" aria-pressed={own.on} aria-label={`${own.label} view`} title={`${own.label} view`} onClick={own.onPick}>
          <Icon icon={own.icon} />
          <span className="vsw-l">{own.label}</span>
        </button>
      ) : null}
      {choices.map((c) => (
        <button key={c.id} type="button" aria-pressed={current === c.id} aria-label={`${c.label} view`} title={`${c.label} view`} onClick={() => onChange(c.id)}>
          <Icon icon={c.icon} />
          <span className="vsw-l">{c.label}</span>
        </button>
      ))}
    </div>
  );
}

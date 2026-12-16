import { useNavigate, useSearch } from "@tanstack/react-router";
import { LayoutGrid, PanelLeft, Plus, Rows3 } from "lucide-react";
import { useCallback, useState } from "react";
import { formatDuration } from "@gt/core";
import { shortDate } from "../../lib/dates.ts";
import type { RootSearch } from "../../router.tsx";
import { Icon } from "../ui.tsx";
import type { PlayingItem } from "./parts.tsx";
import "../../styles/views.css";

export type PlayLayout = "list" | "panes" | "cards";
const KEY = "gt.playing.view";
const LAYOUTS: { value: PlayLayout; label: string; icon: typeof Rows3 }[] = [
  { value: "list", label: "List", icon: Rows3 },
  { value: "panes", label: "Two panes", icon: PanelLeft },
  { value: "cards", label: "Cards", icon: LayoutGrid },
];

/** The chosen layout, remembered in localStorage as `gt.playing.view`. */
export function usePlayLayout(): [PlayLayout, (v: PlayLayout) => void] {
  const [v, set] = useState<PlayLayout>(() => {
    try {
      const s = localStorage.getItem(KEY);
      return s === "panes" || s === "cards" || s === "list" ? s : "list";
    } catch {
      return "list";
    }
  });
  return [
    v,
    (next) => {
      set(next);
      try {
        localStorage.setItem(KEY, next);
      } catch {
        /* private mode: the choice lasts for this visit */
      }
    },
  ];
}

/** List / Two panes / Cards switch, styled like the other view switches. */
export function LayoutSwitcher({ value, onChange }: { value: PlayLayout; onChange: (v: PlayLayout) => void }) {
  return (
    <div className="seg-ctl vsw" role="group" aria-label="Layout">
      {LAYOUTS.map((l) => (
        <button key={l.value} type="button" aria-pressed={value === l.value} aria-label={`${l.label} layout`} title={`${l.label} layout`} onClick={() => onChange(l.value)}>
          <Icon icon={l.icon} />
          <span className="vsw-l">{l.label}</span>
        </button>
      ))}
    </div>
  );
}

/** The open playthrough (`?open=<playthroughId>`), kept in the URL so a reload keeps it. */
export function useOpenParam(): [number | null, (id: number | null) => void] {
  const open = useSearch({ strict: false, select: (s: Record<string, unknown>) => (s as RootSearch).open ?? null } as never) as number | null;
  const navigate = useNavigate();
  const set = useCallback(
    (id: number | null) =>
      void navigate({
        to: ".",
        replace: true,
        search: (prev: Record<string, unknown>) => {
          const { open: _o, ...rest } = prev;
          return id == null ? rest : { ...rest, open: id };
        },
      } as never),
    [navigate],
  );
  return [open, set];
}

/** "Linux, 100%, started 12 Dec": plain words, no separators beyond commas. */
export function metaLine(r: PlayingItem["row"], today: string, showTarget = true): string {
  return [r.platform, showTarget ? r.target : null, r.startedOn ? `started ${shortDate(r.startedOn, today)}` : null].filter(Boolean).join(", ");
}

/** "3h 00m of 14h 25m", or the played time alone when there is no target or the target is hidden (Show time left off). */
export function ofLine(r: PlayingItem["row"], showTarget = true): string {
  return r.targetMin == null || !showTarget ? `${formatDuration(r.playedMin)} played` : `${formatDuration(r.playedMin)} of ${formatDuration(r.targetMin)}`;
}

/** The "+" on a row: opens a strip of +30m / +1h / +2h / Custom under the row (the same AddTime chips as everywhere else). */
export function QuickAdd({ item, open, onToggle }: { item: PlayingItem; open: boolean; onToggle: () => void }) {
  const t = item.row.title;
  return (
    <button type="button" className="ibtn2 pl-plus" aria-label={`Add time to ${t}`} title={`Add time to ${t}`} aria-expanded={open} onClick={onToggle}>
      <Icon icon={Plus} />
    </button>
  );
}

/** True when the keyboard event came from something that types or has its own keys (inputs, selects, comboboxes, menus). */
export function fromField(e: { target: EventTarget }): boolean {
  const el = e.target as HTMLElement;
  return !!el.closest?.('input, textarea, select, [contenteditable="true"], [role="combobox"], [role="menu"], [role="listbox"], dialog');
}

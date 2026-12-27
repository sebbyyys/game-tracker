import { useNavigate, useSearch } from "@tanstack/react-router";
import { LayoutGrid, PanelLeft, Rows3, type LucideIcon } from "lucide-react";
import { useCallback, useState, type MouseEvent, type ReactNode } from "react";
import { formatDuration } from "@gt/core";
import { shortDate } from "../../lib/dates.ts";
import type { RootSearch } from "../../router.tsx";
import { Icon } from "../ui.tsx";
import type { PlayingItem } from "./parts.tsx";
import "../../styles/views.css";
import { joinMeta, PlatformLabel } from "../platforms/PlatformIcon.tsx";

export type PlayLayout = "list" | "panes" | "cards";
const KEY = "gt.playing.view";
export const LAYOUTS: { value: PlayLayout; label: string; icon: typeof Rows3 }[] = [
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

/** A look's own layout, such as Handheld's screens. */
export interface OwnLayout {
  label: string;
  icon: LucideIcon;
  on: boolean;
  onPick: () => void;
}

/** List / Two panes / Cards switch for the phone's View sheet, styled like the other view switches. */
export function LayoutSwitcher({ value, onChange, own }: { value: PlayLayout; onChange: (v: PlayLayout) => void; own?: OwnLayout }) {
  return (
    <div className="seg-ctl vsw" role="group" aria-label="Layout">
      {own ? (
        <button type="button" aria-pressed={own.on} aria-label={`${own.label} layout`} title={`${own.label} layout`} onClick={own.onPick}>
          <Icon icon={own.icon} />
          <span className="vsw-l">{own.label}</span>
        </button>
      ) : null}
      {LAYOUTS.map((l) => (
        <button key={l.value} type="button" aria-pressed={!own?.on && value === l.value} aria-label={`${l.label} layout`} title={`${l.label} layout`} onClick={() => onChange(l.value)}>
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
export function metaLine(r: PlayingItem["row"], today: string, showTarget = true): ReactNode {
  return joinMeta([r.platform ? <PlatformLabel name={r.platform} /> : null, showTarget ? r.target : null, r.startedOn ? `started ${shortDate(r.startedOn, today)}` : null]);
}

/** "3h 00m of 14h 25m" (game time, Steam-aware), or the played time alone when there is no target or the target is hidden (progress towards game length off). */
export function ofLine(r: PlayingItem["row"], showTarget = true): string {
  return r.targetMin == null || !showTarget ? `${formatDuration(r.playedMin)} played` : `${formatDuration(r.playedMin)} of ${formatDuration(r.targetMin)}`;
}

/** True when the keyboard event came from something that types or has its own keys (inputs, selects, comboboxes, menus). */
export function fromField(e: { target: EventTarget }): boolean {
  const el = e.target as HTMLElement;
  return !!el.closest?.('input, textarea, select, [contenteditable="true"], [role="combobox"], [role="menu"], [role="listbox"], dialog');
}

/** A button that opens the game's own menu (the one a right-click gives), under itself. */
export function openGameMenu(e: MouseEvent<HTMLButtonElement>) {
  const b = e.currentTarget.getBoundingClientRect();
  e.currentTarget.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: b.left, clientY: b.bottom }));
}

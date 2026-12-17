import { Bookmark, CalendarDays, Gamepad2, LayoutGrid, Library, CircleCheck, Trophy, Settings, type LucideIcon } from "lucide-react";

/** The sections, in the brief's order. Lookup is not listed: its page is still at /lookup but nothing links to it. `hue` names the lifecycle colour token (--h-*, --t-*). */
export interface Section {
  to: "/" | "/playing" | "/calendar" | "/backlog" | "/wishlist" | "/completed" | "/achievements" | "/lookup" | "/settings";
  label: string;
  short: string;
  icon: LucideIcon;
  hue: "neutral" | "play" | "backlog" | "wish" | "done" | "goal" | "lookup";
}

export const SECTIONS: Section[] = [
  { to: "/", label: "Dashboard", short: "Dashboard", icon: LayoutGrid, hue: "neutral" },
  { to: "/playing", label: "Now playing", short: "Playing", icon: Gamepad2, hue: "play" },
  { to: "/calendar", label: "Calendar", short: "Calendar", icon: CalendarDays, hue: "play" },
  { to: "/backlog", label: "Backlog", short: "Backlog", icon: Library, hue: "backlog" },
  { to: "/wishlist", label: "Wishlist", short: "Wishlist", icon: Bookmark, hue: "wish" },
  { to: "/completed", label: "Completed", short: "Completed", icon: CircleCheck, hue: "done" },
  { to: "/achievements", label: "Achievements", short: "Achievements", icon: Trophy, hue: "goal" },
  { to: "/settings", label: "Settings", short: "Settings", icon: Settings, hue: "neutral" },
];

/** CSS custom properties for a section's hue, for `style={hueVars("play")}`. */
export const hueVars = (hue: Section["hue"]) => ({ "--h": `var(--h-${hue})`, "--t": `var(--t-${hue})`, "--c": `var(--h-${hue})` }) as React.CSSProperties;

export const STATUS_HUE = { backlog: "backlog", playing: "play", completed: "done" } as const;
export const STATUS_LABEL = { backlog: "Backlog", playing: "Now playing", completed: "Completed" } as const;

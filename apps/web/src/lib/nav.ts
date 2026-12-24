import type { LucideIcon } from "lucide-react";
import { AchievementsIcon, BacklogIcon, CalendarIcon, CompletedIcon, DashboardIcon, ListsIcon, PlayingIcon, SettingsIcon, WishlistIcon } from "../components/icons/OwnIcon.tsx";

/** The sections, in the brief's order. Lookup is not listed: its page is still at /lookup but nothing links to it. `hue` names the lifecycle colour token (--h-*, --t-*). */
export interface Section {
  to: "/" | "/playing" | "/calendar" | "/backlog" | "/wishlist" | "/completed" | "/lists" | "/achievements" | "/lookup" | "/settings";
  label: string;
  short: string;
  icon: LucideIcon;
  hue: "neutral" | "play" | "backlog" | "wish" | "done" | "goal" | "lookup";
}

export const SECTIONS: Section[] = [
  { to: "/", label: "Dashboard", short: "Dashboard", icon: DashboardIcon, hue: "neutral" },
  { to: "/playing", label: "Now playing", short: "Playing", icon: PlayingIcon, hue: "play" },
  { to: "/calendar", label: "Calendar", short: "Calendar", icon: CalendarIcon, hue: "play" },
  { to: "/backlog", label: "Backlog", short: "Backlog", icon: BacklogIcon, hue: "backlog" },
  { to: "/wishlist", label: "Wishlist", short: "Wishlist", icon: WishlistIcon, hue: "wish" },
  { to: "/completed", label: "Completed", short: "Completed", icon: CompletedIcon, hue: "done" },
  { to: "/lists", label: "Lists", short: "Lists", icon: ListsIcon, hue: "done" },
  { to: "/achievements", label: "Achievements", short: "Achievements", icon: AchievementsIcon, hue: "goal" },
  { to: "/settings", label: "Settings", short: "Settings", icon: SettingsIcon, hue: "neutral" },
];

/** CSS custom properties for a section's hue, for `style={hueVars("play")}`. */
export const hueVars = (hue: Section["hue"]) => ({ "--h": `var(--h-${hue})`, "--t": `var(--t-${hue})`, "--c": `var(--h-${hue})` }) as React.CSSProperties;

export const STATUS_HUE = { backlog: "backlog", playing: "play", completed: "done" } as const;
export const STATUS_LABEL = { backlog: "Backlog", playing: "Now playing", completed: "Completed" } as const;

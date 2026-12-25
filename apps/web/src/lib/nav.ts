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

/** Where a game stands, for a label. A wishlist game is stored as a backlog game that isn't owned. */
export const statusOf = (g: { status: keyof typeof STATUS_LABEL; owned: boolean }): { hue: Section["hue"]; label: string } =>
  g.status === "backlog" && !g.owned ? { hue: "wish", label: "Wishlist" } : { hue: STATUS_HUE[g.status], label: STATUS_LABEL[g.status] };

import type { Style } from "../../lib/looks.ts";

/**
 * Every dashboard panel, in the default order. This list is the registry: the layout (order, hidden panels) is saved
 * against these ids, and the page draws whatever is visible.
 *
 * To add a chart: add a line here (id, title, kind, defaultVisible) and its component to CHART_PANELS in ChartPanels.tsx.
 * Charts you add should be defaultVisible: false so the dashboard stays as it was until someone turns them on.
 * Ids are saved in localStorage, so never rename one.
 */
export type PanelKind =
  /** Full width, on its own row. */
  | "block"
  /** Part of the goal row: the goal on the left, the others stacked beside it. */
  | "mid"
  /** A card in the column grid under the sessions. */
  | "card"
  /** A panel in the two-column hub (a wide column and a narrow one): the Midnight home. */
  | "hub";

export interface PanelDef {
  id: string;
  title: string;
  kind: PanelKind;
  defaultVisible: boolean;
  /** Hub panels only: which column they sit in. */
  col?: "main" | "side";
  /** Only these looks have it; the others never list it. */
  only?: readonly Style[];
}

export const PANELS: readonly PanelDef[] = [
  { id: "hero", title: "Now and this week", kind: "block", defaultVisible: true },
  { id: "leftoff", title: "Where you left off", kind: "block", defaultVisible: false },
  { id: "suggestions", title: "Suggestions", kind: "block", defaultVisible: true },
  { id: "onthisday", title: "Looking back", kind: "block", defaultVisible: true },
  { id: "nowplaying", title: "Now playing", kind: "block", defaultVisible: true },
  { id: "continue", title: "Continue playing", kind: "hub", col: "main", defaultVisible: false },
  { id: "rhythm", title: "Play rhythm", kind: "hub", col: "main", defaultVisible: false },
  { id: "kpis", title: "Key numbers", kind: "hub", col: "side", defaultVisible: false },
  { id: "achievements", title: "Achievements and up next", kind: "hub", col: "side", defaultVisible: false },
  { id: "deal", title: "Wishlist deal", kind: "hub", col: "side", defaultVisible: false },
  { id: "goal", title: "Yearly goal", kind: "mid", defaultVisible: true },
  { id: "finished", title: "Finished", kind: "mid", defaultVisible: true },
  { id: "backlog", title: "Backlog", kind: "mid", defaultVisible: true },
  { id: "sessions", title: "Play sessions", kind: "block", defaultVisible: true },
  { id: "picks", title: "Something new tonight", kind: "block", defaultVisible: true, only: ["lamplight"] },
  { id: "latest", title: "Recent sessions", kind: "block", defaultVisible: true, only: ["lamplight"] },
  { id: "heatmap", title: "Play calendar", kind: "block", defaultVisible: false },
  { id: "upnext", title: "Up next", kind: "card", defaultVisible: true },
  { id: "recent", title: "Recently finished", kind: "card", defaultVisible: true },
  { id: "breakdown", title: "Backlog breakdown", kind: "card", defaultVisible: true },
  { id: "backlogage", title: "Backlog age", kind: "card", defaultVisible: true },
  { id: "genres", title: "Genres", kind: "card", defaultVisible: true },
  { id: "releaseage", title: "New or older games", kind: "card", defaultVisible: true },
  { id: "scores", title: "Scores", kind: "card", defaultVisible: true },
  { id: "platform", title: "Finished by platform", kind: "card", defaultVisible: true },
  { id: "facts", title: "Quick facts", kind: "card", defaultVisible: true },
  { id: "hoursweek", title: "Hours played per week", kind: "card", defaultVisible: false },
  { id: "habits", title: "Playing habits", kind: "card", defaultVisible: false },
  { id: "spending", title: "What you spent", kind: "card", defaultVisible: false },
  { id: "people", title: "Who you play with", kind: "card", defaultVisible: false },
  { id: "startedfinished", title: "Started and finished per month", kind: "card", defaultVisible: false },
  { id: "scorespread", title: "Score spread", kind: "card", defaultVisible: false },
  { id: "backlogtime", title: "Backlog size over time", kind: "card", defaultVisible: false },
  { id: "platformsplayed", title: "Platforms of games played", kind: "card", defaultVisible: false },
  { id: "timeline", title: "Play timeline", kind: "block", defaultVisible: true },
  { id: "timeToFinish", title: "Time to finish", kind: "card", defaultVisible: false },
  { id: "comingsoon", title: "Coming soon", kind: "block", defaultVisible: true },
];

export const PANEL_BY_ID: ReadonlyMap<string, PanelDef> = new Map(PANELS.map((p) => [p.id, p]));

/**
 * Midnight's own starting layout: the hub panels on, and the panels they replace (the Now playing band, the Finished and
 * Backlog stats, the Up next table) off. Continue playing is off too: the hero shows the same game and numbers.
 * Classic keeps `defaultVisible` as it always was.
 */
export const MIDNIGHT_VISIBLE: Readonly<Record<string, boolean>> = {
  leftoff: true,
  continue: false,
  rhythm: true,
  kpis: true,
  achievements: true,
  deal: true,
  nowplaying: false,
  finished: false,
  backlog: false,
  upnext: false,
  backlogage: false,
  genres: false,
  releaseage: false,
};

/** What each look starts with, over the panels' own `defaultVisible`. A look not listed starts like Classic. */
export const LOOK_VISIBLE: Readonly<Partial<Record<Style, Readonly<Record<string, boolean>>>>> = {
  midnight: MIDNIGHT_VISIBLE,
  // Lamplight's home is short: the hero, goals, time played, picks and two lists. The rest is under Edit dashboard.
  lamplight: { leftoff: true, nowplaying: false, finished: false, backlog: false, upnext: false, breakdown: false, scores: false, platform: false, facts: false, timeline: false, comingsoon: false, backlogage: false, genres: false, releaseage: false },
  handheld: { leftoff: true, rhythm: true, kpis: true, nowplaying: false, finished: false, backlog: false, breakdown: false, scores: false, platform: false, facts: false, timeline: false, backlogage: false, genres: false, releaseage: false },
};

/** The panels a look starts with first, in its own order; the rest follow in the order above. */
export const LOOK_ORDER: Readonly<Partial<Record<Style, readonly string[]>>> = {
  midnight: ["hero", "leftoff", "suggestions", "onthisday", "nowplaying", "continue", "kpis", "goal", "finished", "backlog", "rhythm", "achievements", "deal"],
  lamplight: ["hero", "leftoff", "suggestions", "onthisday", "goal", "sessions", "picks", "latest", "recent"],
  handheld: ["hero", "leftoff", "suggestions", "onthisday", "goal", "sessions", "rhythm", "upnext", "recent", "kpis", "comingsoon"],
};

import type {
  Achievement,
  BacklogRow,
  Completion,
  CompletedRow,
  Dashboard,
  Game,
  LookupItem,
  Playthrough,
  PickSuggestion,
  PlayingRow,
  Settings,
  Wrapped,
} from "@gt/core";

export type { Achievement, BacklogRow, Completion, CompletedRow, Dashboard, Game, LookupItem, PickSuggestion, Playthrough, PlayingRow, Settings, Wrapped };

/** GET /api/sessions: one logged "+ time", with its game. */
export interface SessionItem {
  id: number;
  playedOn: string;
  minutes: number;
  note: string | null;
  playthroughId: number;
  gameId: number;
  title: string;
}

/** GET /api/tags */
export interface TagCount {
  name: string;
  count: number;
}

/** Filters for GET /api/activity and /api/activity/export.csv. */
export interface ActivityFilter {
  q?: string;
  source?: "ui" | "api" | "cli";
  area?: "game" | "session" | "playthrough" | "completion" | "achievement" | "lookup" | "settings" | "import" | "backup" | "undo";
  from?: string;
  to?: string;
}

export interface SteamPreview {
  steamId: string;
  owned: number;
  add: { appId: number; name: string; playtimeMin: number; lastPlayedOn: string | null; playedBefore: boolean }[];
  link: { gameId: number; title: string; appId: number; steamName: string }[];
  achievements: {
    gameId: number;
    title: string;
    appId: number;
    updates: { achievementId: number; name: string; unlockedOn: string; rarityPct: number | null }[];
    unlocked: { apiName: string; name: string; description: string | null; unlockedOn: string; rarityPct: number | null }[];
    tracked: number;
  }[];
  skipped: { title: string; reason: string }[];
}
export interface SteamJob {
  id: string;
  state: "running" | "done" | "failed";
  progress: { done: number; total: number; step: string };
  result: SteamPreview | null;
  error: string | null;
}
export interface SteamApplyBody {
  previewId: string;
  add: number[];
  platform?: string | null;
  link: number[];
  achievements: { gameId: number; updates: boolean; addUnlocked: boolean }[];
}

export interface PlaySession {
  id: number;
  playthroughId: number;
  playedOn: string;
  minutes: number;
  note: string | null;
}

export interface GameDetail {
  game: Game;
  playthroughs: (Playthrough & { sessions: PlaySession[] })[];
  completions: Completion[];
  achievements: Achievement[];
}

export interface BacklogView {
  today: string;
  rows: { game: Game; row: BacklogRow }[];
}
export interface PlayingView {
  today: string;
  rows: { game: Game; playthrough: Playthrough; row: PlayingRow }[];
}
export interface CompletedView {
  today: string;
  rows: { game: Game; completion: Completion | null; row: CompletedRow | null }[];
}

export interface AchievementSummaryRow {
  gameId: number;
  title: string;
  total: number;
  unlocked: number;
  pct: number | null;
  complete: boolean;
  rareCount: number;
}

export interface ActivityItem {
  id: number;
  at: string;
  action: string;
  summary: string;
  source: string;
  undoneAt: string | null;
  undoable: boolean;
}

export interface AuthStatus {
  authMode: "password" | "none";
  signedIn: boolean;
  version: string;
}

export type SettingsWithEffective = Settings & { effectiveStatsYear?: number };

/** GET /api/enrich: art and link lookup status. */
export interface EnrichStatus {
  enabled: boolean;
  paused: boolean;
  current: string | null;
  lastError: string | null;
  queued: number;
  found: number;
  notFound: number;
  skipped: number;
  error: number;
  missingBackloggd: number;
  missingHltb: number;
}

export interface EnrichBody {
  steamAppId?: number | null;
  notOnSteam?: boolean;
}

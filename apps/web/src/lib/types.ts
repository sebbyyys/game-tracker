import type {
  Achievement,
  BacklogRow as CoreBacklogRow,
  Completion,
  CompletedRow,
  Dashboard,
  Game,
  LookupItem,
  Playthrough,
  PlaySource,
  PickSuggestion,
  PlayingRow,
  RunNote,
  Settings,
  WaitingTime,
  Wrapped,
} from "@gt/core";

export type { Achievement, Completion, CompletedRow, Dashboard, Game, LookupItem, PickSuggestion, Playthrough, PlayingRow, Settings, Wrapped };

/**
 * A game as the table views (`/api/views/*`) carry it: no genre, genres, developers, series, critic score, notes, links, HLTB main + extra, origin or added date.
 * Those come from `useGame(id)` (`/api/games/{id}`) when a drawer opens.
 */
export type ViewGame = Omit<Game, "genre" | "genres" | "developers" | "series" | "criticScore" | "criticSource" | "notes" | "backloggdUrl" | "hltbUrl" | "hltbExtraMin" | "origin" | "addedOn">;
/** Backlog row without what `game` already says (title, priority and the HLTB times). */
export type BacklogRow = Omit<CoreBacklogRow, "title" | "priority" | "hltbMainMin" | "hltbExtraMin" | "hltb100Min"> & {
  /** "What next" score 0 to 100 (null: ongoing) and why. */
  whatNext: number | null;
  whatNextReasons: string[];
};

/** GET /api/sessions: one logged "+ time", with its game. */
export interface SessionItem {
  id: number;
  playedOn: string;
  minutes: number;
  note: string | null;
  /** steam: one row per playthrough per day from Steam sync; manual: logged by you. */
  source: PlaySource;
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
  area?: "game" | "session" | "playthrough" | "completion" | "achievement" | "list" | "lookup" | "settings" | "import" | "backup" | "undo";
  from?: string;
  to?: string;
}

export interface SteamPreview {
  steamId: string;
  owned: number;
  add: { appId: number; name: string; playtimeMin: number; lastPlayedOn: string | null; playedBefore: boolean }[];
  tracked: { gameId: number; appId: number; name: string; playtimeMin: number; lastPlayedOn: string | null }[];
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
  source: PlaySource;
  /** Minutes per local hour of that day; left out when the time of day isn't known. */
  hours?: Record<string, number>;
}

export interface GameDetail {
  game: Game;
  /** `journal`: the run's notes and Area history, oldest first. */
  playthroughs: (Playthrough & { sessions: PlaySession[]; journal: RunNote[] })[];
  completions: Completion[];
  achievements: Achievement[];
  /** Play time a tracker saw before the game was started. */
  waitingTime?: WaitingTime | null;
  /** Automatic lookups for a newly added game are still under way. */
  lookingUp?: boolean;
}

export interface BacklogView {
  today: string;
  rows: { game: ViewGame; row: BacklogRow }[];
}
export interface PlayingView {
  today: string;
  rows: { game: ViewGame; playthrough: Playthrough; row: PlayingRow }[];
}
export interface CompletedView {
  today: string;
  rows: { game: ViewGame; completion: Completion | null; row: CompletedRow | null }[];
}

/** GET /api/counts: the sidebar numbers. */
export interface Counts {
  backlog: number;
  playing: number;
  completed: number;
  lookupPending: number;
  wishlist: number;
}

/** GET /api/setup: the "Get started" card. `setup` is null on installs that were there before the card existed. */
export interface SetupStep {
  id: "games" | "steam" | "goal" | "examples";
  done: boolean;
  optional: boolean;
}
export interface SetupView {
  hidden: boolean;
  steps: SetupStep[];
  /** Example games still there. `changed`: you have done something with it since. */
  examples: { id: number; title: string; changed: boolean }[];
  exampleLookupIds: number[];
}
export interface SetupState {
  setup: SetupView | null;
}

/** GET /api/games/index: search lists and pickers. */
export interface GameIndexItem {
  id: number;
  title: string;
  status: Game["status"];
  hltbMainMin: number | null;
  steamAppId: number | null;
  artStatus: Game["artStatus"];
  artVersion: number;
  artKinds: Game["artKinds"];
  artPrefs?: Game["artPrefs"];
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
  /** Display name of the person who did it, or null (API token, Steam sync, imports, older entries). */
  by?: string | null;
  undoneAt: string | null;
  undoable: boolean;
}

export interface SessionUser {
  id: number;
  username: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface AuthStatus {
  authMode: "password" | "none";
  /** False when the password form is turned off (PASSWORD_LOGIN=off with SSO configured). */
  passwordLogin: boolean;
  /** Set when SSO is configured: the sign-in button's text. */
  oidc: { label: string } | null;
  signedIn: boolean;
  user: SessionUser | null;
  version: string;
}

export interface ProfileSession {
  id: string;
  current: boolean;
  createdAt: string;
  expiresAt: string;
  userAgent: string | null;
}

export interface Profile extends SessionUser {
  isAdmin: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  hasPassword: boolean;
  totpEnabled: boolean;
  recoveryCodesLeft: number;
  /** The single sign-on account linked to this account, or null. */
  oidc: { issuer: string; email: string | null } | null;
  sessions: ProfileSession[];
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

/** How the automatic Steam achievement sync stands (`/api/achievements/sync/status`). */
export interface SyncStatus {
  configured: boolean;
  enabled: boolean;
  running: boolean;
  lastRunAt: string | null;
  lastRun: { at: string; games: number; added: number; unlocked: number; unlockedRare?: number; firstRead?: boolean; skipped: number; stoppedBecause: string | null } | null;
  nextRunAt: string | null;
  tracked: number;
}

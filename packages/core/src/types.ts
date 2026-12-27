/**
 * Domain types shared by server, web and the calculation module.
 * Every duration is an integer number of minutes (`*Min`). Every date is an ISO `yyyy-mm-dd` string.
 * Missing values are `null`, never `undefined`, so JSON round-trips are lossless.
 */
import type { ArtPrefs } from "./art.ts";

export const GAME_TYPES = ["Game", "DLC"] as const;
export type GameType = (typeof GAME_TYPES)[number];

export const PRIORITIES = ["High", "Medium", "Low"] as const;
export type Priority = (typeof PRIORITIES)[number];
/** Key used in settings.priorityPoints for a game with no priority. */
export const UNSET_PRIORITY = "Unset" as const;
export type PriorityKey = Priority | typeof UNSET_PRIORITY;

export const STATUSES = ["backlog", "playing", "completed"] as const;
export type GameStatus = (typeof STATUSES)[number];

/** Whether the game entered the tracker via the backlog or straight into completed (drives "came from backlog"). */
export const ORIGINS = ["backlog", "direct"] as const;
export type GameOrigin = (typeof ORIGINS)[number];

export const RUN_RESULTS = ["dropped", "shelved"] as const;
export const TARGETS = ["Main", "Main+Extra", "100%"] as const;
export type Target = (typeof TARGETS)[number];

export const RECOMMEND = ["Yes", "No", "Maybe"] as const;
export type Recommend = (typeof RECOMMEND)[number];

export const ACHIEVEMENT_TYPES = ["Base", "DLC"] as const;
export type AchievementType = (typeof ACHIEVEMENT_TYPES)[number];

export const ACHIEVEMENT_STATUSES = ["Unlocked", "Locked"] as const;
export type AchievementStatus = (typeof ACHIEVEMENT_STATUSES)[number];

export const LOOKUP_STATUSES = ["Pending", "Filled", "Not Found", "Added", "Duplicate"] as const;
/** Art lookup state (see the server's enricher). */
export const ART_STATUSES = ["pending", "found", "not_found", "skipped", "error"] as const;
export type ArtStatus = (typeof ART_STATUSES)[number];
/** Cached art files: Steam library hero (banner), store header (460×215) and logo. */
export const ART_KINDS = ["hero", "header", "logo"] as const;
export type ArtKind = (typeof ART_KINDS)[number];
export type LookupStatus = (typeof LOOKUP_STATUSES)[number];

export type ISODate = string;

export const CRITIC_SOURCES = ["metacritic", "igdb"] as const;
export type CriticSource = (typeof CRITIC_SOURCES)[number];

export interface Game {
  id: number;
  title: string;
  releaseYear: number | null;
  type: GameType;
  platform: string | null;
  genre: string | null;
  owned: boolean;
  playedBefore: boolean;
  priority: Priority | null;
  hltbMainMin: number | null;
  hltbExtraMin: number | null;
  hltb100Min: number | null;
  /** The day you got it; on the wishlist, the day you wanted it. Not when you decided to play (that is a run's start). */
  addedOn: ISODate | null;
  /** What you paid, in hundredths of `paidCurrency` (0 = free or a gift). Both are null when you haven't said. */
  paidMinor: number | null;
  /** Three letters, like GBP. */
  paidCurrency: string | null;
  notes: string | null;
  backloggdUrl: string | null;
  hltbUrl: string | null;
  status: GameStatus;
  origin: GameOrigin;
  /** Steam app the art came from (set by the enricher, or by hand). */
  steamAppId: number | null;
  /** null = not looked up yet. */
  artStatus: ArtStatus | null;
  /** Changes whenever the cached art changes (append to image URLs). */
  artVersion: number;
  artKinds: ArtKind[];
  /** Your own pictures and where they are focused; null or absent when there are neither. */
  artPrefs?: ArtPrefs | null;
  /** Your labels, in the order you added them. */
  tags: string[];
  /** Steam achievement tracking: null = automatic (playing or completed), true = always, false = never. */
  trackAchievements: boolean | null;
  /** When achievements were last synced from Steam (ISO timestamp). */
  achievementsSyncedAt: string | null;
  /** IGDB game id (null: unknown). */
  igdbId: number | null;
  /** Exact release date (yyyy-mm-dd) when a source knows it; releaseYear is the year. */
  releaseDate: ISODate | null;
  /** Last automatic details lookup (ISO timestamp); null = never tried. */
  detailsCheckedAt: string | null;
  /** Steam's total play time for this game, in minutes. */
  steamPlaytimeMin: number | null;
  /** Steam's last-played date. */
  steamLastPlayedOn: ISODate | null;
  /** Fields the automatic details lookup leaves alone (you undid or cleared them). */
  detailsSkip: string[];
  /** When the two Steam play fields were last read (ISO timestamp). */
  steamPlaytimeSyncedAt: string | null;
  /** Price alert target in minor units of the price currency (pence); null = no alert. */
  priceTargetMinor: number | null;
  /** ProtonDB rating (platinum, gold, silver, bronze, borked, pending); null = no reports or not checked. */
  protondbTier: string | null;
  /** Steam Deck compatibility; null = not checked. */
  deckStatus: "verified" | "playable" | "unsupported" | "unknown" | null;
  /** Last ProtonDB / Steam Deck lookup (ISO timestamp); null = never. */
  compatCheckedAt: string | null;
  /** Your mark for a game that never ends (an online or live-service game). Ongoing games are left out of backlog totals and "time left". */
  ongoing: boolean;
  /** Why Steam suggests marking it ongoing (e.g. "Free to play, Online PvP"); null = no suggestion or not checked. */
  ongoingHint: string | null;
  /** You accepted or dismissed the suggestion; the hint is hidden afterwards. */
  ongoingReviewed: boolean;
  /** Steam lists it as Early Access; null = not checked. */
  earlyAccess: boolean | null;
  /** Steam's release text when there is no exact day ("Q2 2027", "Coming soon"); null otherwise. */
  releaseNote: string | null;
  /** Every genre the store lists (Steam, else IGDB); `genre` is the one you edit. null = never looked up, [] = none listed. */
  genres: string[] | null;
  /** Who made it (Steam, else IGDB). null = never looked up, [] = none listed. Kept by the server, like `genres`. */
  developers: string[] | null;
  /** Series and franchise names from IGDB. null = never looked up, [] = none. */
  series: string[] | null;
  /** Critics' score out of 100; null = none known. Information only: nothing is worked out from it. */
  criticScore: number | null;
  /** Where `criticScore` came from; null when there is no score. */
  criticSource: CriticSource | null;
}

export interface Playthrough {
  id: number;
  gameId: number;
  /** Exactly one active playthrough per playing game. Closed ones are kept as history. */
  active: boolean;
  target: Target;
  startedOn: ISODate | null;
  /** Paused: left out of the time-left total and of staleness warnings. */
  onHold: boolean;
  /** Minutes already on the game's clock when tracking started. */
  clockStartMin: number;
  /** Total minutes on the game's clock (includes clockStartMin). */
  playedMin: number;
  currentArea: string | null;
  lastPlayedOn: ISODate | null;
  notes: string | null;
  /** Optional per-playthrough HLTB overrides; fall back to the game's values when null. */
  hltbMainMin: number | null;
  hltbExtraMin: number | null;
  hltb100Min: number | null;
  /** Optional run name ("First playthrough", "100%"). Null shows as "Run N". */
  name: string | null;
  /** How the run ended when it was not completed. Completed runs have a completion record instead. */
  result: RunResult | null;
  endedOn: ISODate | null;
  review: string | null;
  /** When the story was finished. Either story field may be filled without the other; both are null or absent otherwise. */
  storyOn?: ISODate | null;
  /** This run's own time when the story was finished (on the scale of a completion's `playedMin`, not the game's clock). */
  storyMin?: number | null;
  /** Who you played this run with. Read it through `namesOfRun`. */
  playedWith?: string[];
}

export type RunResult = (typeof RUN_RESULTS)[number];

export const RUN_NOTE_KINDS = ["note", "area"] as const;
export type RunNoteKind = (typeof RUN_NOTE_KINDS)[number];

/** A dated entry on a run: your own journal note, or the history of its "Area" box (written by the server). */
export interface RunNote {
  id: number;
  playthroughId: number;
  notedOn: ISODate;
  kind: RunNoteKind;
  text: string;
}

/** A game as a list shows it: enough for its cover, status and score. */
export interface ListGame {
  id: number;
  title: string;
  status: GameStatus;
  /** False for a wishlist game, which is stored as backlog. */
  owned: boolean;
  releaseYear: number | null;
  platform: string | null;
  steamAppId: number | null;
  artVersion: number;
  artKinds: ArtKind[];
  artPrefs?: ArtPrefs | null;
  /** Your best completion score; null when you never scored it. */
  score: number | null;
}

/** How one list can be shown. */
export const LIST_VIEWS = ["list", "covers", "details"] as const;
export type ListViewMode = (typeof LIST_VIEWS)[number];

/** One of your own lists, as the overview shows it. Deleted games are left out. */
export interface GameList {
  id: number;
  name: string;
  note: string | null;
  /** Show 1, 2, 3 beside the games. */
  numbered: boolean;
  /** The view it opens in; null is the plain list. */
  view: ListViewMode | null;
  createdAt: string;
  updatedAt: string;
  /** The games on the list, in list order. */
  gameIds: number[];
  /** The first four of them, for the card. */
  covers: ListGame[];
  /** The game whose art is the cover, while that game is on the list; else null. */
  coverGame: ListGame | null;
  /** Your own cover picture (a file name that changes with the picture), or null. With neither, the cover is the four-game mosaic. */
  coverPicture: string | null;
}

export interface ListEntry {
  game: ListGame;
  note: string | null;
}

export interface GameListDetail extends GameList {
  items: ListEntry[];
}

export interface BestGame {
  game: ListGame;
  /** The best score among the finishes that count (that year's, or all). */
  score: number;
  completedOn: ISODate;
}

/** Your best-scored games. Worked out when asked; nothing is stored. */
export interface BestOf {
  year: number | null;
  genre: string | null;
  items: BestGame[];
  /** Years with a scored finish, newest first, and the genres of the scored games, for the pickers. */
  years: number[];
  genres: string[];
}

export interface Completion {
  id: number;
  gameId: number;
  playthroughId: number | null;
  /** When it was started; null when unknown. */
  startedOn: ISODate | null;
  completedOn: ISODate;
  playedMin: number | null;
  score: number | null; // 1..10
  hundredPercent: boolean | null;
  recommend: Recommend | null;
  notes: string | null;
  /** Optional override; falls back to the game's HLTB main. */
  hltbMainMin: number | null;
  /** When the story was finished, and the run's time at that point; see {@link Playthrough.storyMin}. */
  storyOn?: ISODate | null;
  storyMin?: number | null;
  /** Who you played with, only while it has no playthrough (which otherwise keeps them). Read it through `namesOfRun`. */
  playedWith?: string[];
}

export interface Achievement {
  id: number;
  gameId: number;
  name: string;
  description: string | null;
  type: AchievementType;
  status: AchievementStatus;
  unlockedOn: ISODate | null;
  rarityPct: number | null;
  notes: string | null;
  /** Steam's achievement API name, used to match Steam achievements (null for hand-added ones). */
  steamApiName: string | null;
  /** Steam supplied an icon; the server serves it at /api/achievements/{id}/icon. */
  hasIcon?: boolean;
  /** Steam hides the description until it is unlocked (so it may be missing). */
  hidden?: boolean;
  /** The user is going for this one. Stays true after it unlocks. */
  target: boolean;
  /** When it was marked as a target (ISO timestamp), null when it isn't one. */
  targetedAt: string | null;
}

export interface LookupItem {
  id: number;
  name: string;
  status: LookupStatus;
  hltbMainMin: number | null;
  hltbExtraMin: number | null;
  hltb100Min: number | null;
  matchedAs: string | null;
  matchPct: number | null;
  /** HowLongToBeat page for the match; copied to the game when promoted. */
  hltbUrl: string | null;
  notes: string | null;
  gameId: number | null;
}

export interface LengthBucket {
  label: string;
  fromHours: number;
  pickBonus: number;
}

export interface ScoreBand {
  label: string;
  fromScore: number;
}

export interface Settings {
  yearlyGoal: number;
  hoursPerWeek: number;
  /** null = follow the current year. */
  statsYear: number | null;
  quickWinUnderHours: number;
  staleAfterDays: number;
  priorityPoints: Record<PriorityKey, number>;
  /** Sorted ascending by fromHours. */
  lengthBuckets: LengthBucket[];
  /** Sorted ascending by fromScore. */
  scoreBands: ScoreBand[];
  /** Start years of each era, ascending, e.g. [1980, 1990, ...]. */
  releaseEras: number[];
  platforms: string[];
  /** The platform every newly added game gets (one of `platforms`); null = none. */
  defaultPlatform: string | null;
  /** Wishlist price tracking. */
  prices: PriceSettings;
  /** Automatic game details. */
  details: DetailsSettings;
  /** Steam keeps the tracker current (needs STEAM_API_KEY and STEAM_ID on the server). */
  steam: SteamSettings;
  /** Now playing display options. */
  playing: PlayingSettings;
  /** Extra goals beside the yearly one (which stays in yearlyGoal). */
  goals: GoalsSettings;
  /** Stale-game nudges and the weekly digest. */
  notify: NotifySettings;
  /** Backlog page: "What next" weights and saved views. */
  backlog: BacklogSettings;
  /** "Check my data": findings marked as fine. */
  dataCheck: DataCheckSettings;
}

export interface DataCheckSettings {
  /** Keys of the findings marked as fine, oldest first. */
  hidden: string[];
}

/** `stale` and `digest` left unset mean "on when a phone or Discord channel is set up". Day is 1 (Monday) to 7 (Sunday). */
export interface NotifySettings {
  stale?: boolean;
  digest?: boolean;
  /** Post starts and finishes to Discord. Unset means off. */
  progress?: boolean;
  digestDay: number;
  digestHour: number;
}

/** How much each thing counts in the "What next" ranking; 0 turns it off, 1 is the usual weight. */
export interface WhatNextWeights {
  priority: number;
  length: number;
  waiting: number;
  owned: number;
  price: number;
}

/** A saved Backlog view: the search, scope, tags, column filters and sort. */
export interface BacklogSavedView {
  id: string;
  name: string;
  q: string;
  own: "all" | "owned" | "wishlist";
  kind?: "all" | "finishable" | "ongoing";
  tags: string[];
  filters: Record<string, string[]>;
  sort: { id: string; desc: boolean } | null;
}

export interface BacklogSettings {
  /** null or missing = nothing saved yet, so the starter views are offered. */
  views?: BacklogSavedView[] | null;
  whatNext: WhatNextWeights;
}

/** Optional extra goals; null or missing = off. Hours are whole or half hours. */
export interface GoalsSettings {
  weekHours?: number | null;
  monthHours?: number | null;
  monthAchievements?: number | null;
  monthGames?: number | null;
}

export interface PlayingSettings {
  /** "Progress towards game length": % done, time left and estimated finish, from HowLongToBeat. Default off. */
  showProgress: boolean;
  /** The game pinned to the top of Now playing (null or missing = none). */
  pinnedGameId?: number | null;
}

export interface SteamSettings {
  /** What to do when a backlog game gains play time on Steam: ask first, move it to Now playing, or nothing. */
  playtimeSync: "ask" | "auto" | "off";
  /** New games on your Steam wishlist: ask before adding them, add them automatically, or ignore them. */
  wishlistSync: "ask" | "auto" | "off";
}

export type SuggestionKind = "start_playing" | "mark_complete";

/** Something Steam data suggests; shown until you accept or dismiss it. */
export interface Suggestion {
  id: number;
  gameId: number;
  title: string;
  status: GameStatus;
  kind: SuggestionKind;
  /** Plain sentence, e.g. "You played 2h 10m on Steam since 3 Dec." */
  reason: string;
  payload: { playedMin?: number; steamPlaytimeMin?: number; achievement?: string; beforeMin?: number; days?: { date: string; minutes: number; hours?: Record<string, number> }[]; runMode?: "continue" | "new"; runLabel?: string; hasRuns?: boolean; source?: string; label?: string; repaired?: boolean };
  createdAt: string;
}

/** Play time a tracker saw before a game was started; starting it puts this on the run. */
export interface WaitingTime {
  /** The tracker's name, e.g. "Steam". */
  source: string;
  minutes: number;
  days: { date: string; minutes: number }[];
  /** What a new run's clock starts at when the time goes on it. */
  clockMin: number;
}

export interface PriceSettings {
  /** Store names (as IsThereAnyDeal spells them) ignored when picking the lowest price. */
  excludedStores: string[];
  /** Two-letter country code used for prices, e.g. "GB". */
  region: string;
  /** Up to 3 store names shown side by side. */
  shownStores: string[];
  /** Price alerts also consider key-shop prices (GG.deals). Default on. */
  alertKeyshops: boolean;
  /** Show key shop prices (GG.deals, and key shops IsThereAnyDeal lists). Default on. */
  showKeyshops: boolean;
}

export interface DetailsSettings {
  /** Fill empty year, genre, type, lengths and ids automatically (IGDB, then the Steam store). */
  autoFill: boolean;
}

/** Everything the calculation module needs, as plain data. */
export interface TrackerData {
  games: Game[];
  playthroughs: Playthrough[];
  completions: Completion[];
  achievements: Achievement[];
  /** Dated time of the runs, for their pace. */
  sessions?: readonly { playthroughId: number; playedOn: string; minutes: number }[];
}

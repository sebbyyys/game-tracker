/** Release status and decades for wishlist games. Pure, so they are unit tested. */

export type ReleaseStatus = "out" | "soon";
export type GroupBy = "status" | "decade" | "none";

export interface ReleaseFacts {
  year: number | null;
  releaseDate?: string | null;
  /** Steam's text when there is no exact day ("Q2 2027", "To be announced"). */
  releaseNote?: string | null;
  /** Playable but unfinished. */
  earlyAccess?: boolean | null;
  price: { currentMinor: number | null };
}

/** The four release sections, in display order. */
export type ReleaseSection = "out" | "early" | "date" | "soon";

/** Today as yyyy-mm-dd in local time. */
export const todayIso = (now: Date = new Date()): string => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

/**
 * Is the game out? In order:
 * 1. An exact release date decides: today or earlier is out, later is coming soon.
 * 2. A release year in the past is out; one in the future is coming soon.
 * 3. This year with no exact date, or no year at all: a store price (not one you typed in) means it is on sale, so it is out.
 *    Without a store price it is coming soon: nothing says it has been released.
 */
export function releaseStatus(g: ReleaseFacts, today: string = todayIso()): ReleaseStatus {
  if (g.releaseDate) return g.releaseDate <= today ? "out" : "soon";
  const thisYear = Number(today.slice(0, 4));
  if (g.year != null && g.year < thisYear) return "out";
  if (g.year != null && g.year > thisYear) return "soon";
  return g.price.currentMinor != null ? "out" : "soon";
}

/** "2010s", or "Unknown" when there is no year. */
export function decadeOf(g: Pick<ReleaseFacts, "year" | "releaseDate">): string {
  const y = g.year ?? (g.releaseDate ? Number(g.releaseDate.slice(0, 4)) : null);
  return y == null || !Number.isFinite(y) ? "Unknown" : `${Math.floor(y / 10) * 10}s`;
}

/** Newest decade first, Unknown last. */
export const sortDecades = (keys: Iterable<string>): string[] =>
  [...new Set(keys)].sort((a, b) => (a === "Unknown" ? 1 : b === "Unknown" ? -1 : Number.parseInt(b) - Number.parseInt(a)));

export const STATUS_ORDER = ["Out now", "Early access", "Date announced", "Coming soon"] as const;
const SECTION_LABEL: Record<ReleaseSection, (typeof STATUS_ORDER)[number]> = { out: "Out now", early: "Early access", date: "Date announced", soon: "Coming soon" };
export const sectionLabel = (s: ReleaseSection): (typeof STATUS_ORDER)[number] => SECTION_LABEL[s];

/**
 * Which section a game sits in. Early access wins over any date. Otherwise out games are Out now; unreleased ones with an exact
 * future date are Date announced; the rest (a year, a quarter, "to be announced") are Coming soon.
 */
export function releaseSection(g: ReleaseFacts, today: string = todayIso()): ReleaseSection {
  if (g.earlyAccess === true) return "early";
  if (releaseStatus(g, today) === "out") return "out";
  return g.releaseDate ? "date" : "soon";
}

/** A game that isn't out and has no price at all: its price cells say "Not out yet". Early access games are priced like any other. */
export const isNotOutYet = (g: ReleaseFacts & { price: { currentMinor: number | null; effectiveMinor: number | null } }, today?: string): boolean =>
  g.price.effectiveMinor == null && g.earlyAccess !== true && releaseStatus(g, today) === "soon";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2027-03-12" as "12 Mar 2027" (no time zone maths: the text is read straight from the string). */
export function longDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[(m ?? 1) - 1]} ${y}`;
}

/** Whole days from `today` to `iso` (negative for the past), counted on the calendar. */
const utcDay = (iso: string): number => {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y!, (m ?? 1) - 1, d ?? 1);
};
const daysUntil = (iso: string, today: string): number => Math.round((utcDay(iso) - utcDay(today)) / 86_400_000);

/** "tomorrow", "in 5 days", "in 3 weeks", "in 3 months", "in 2 years". */
export function relativeUntil(iso: string, today: string = todayIso()): string {
  const d = daysUntil(iso, today);
  if (d <= 0) return "today";
  if (d === 1) return "tomorrow";
  if (d < 14) return `in ${d} days`;
  if (d < 60) return `in ${Math.round(d / 7)} weeks`;
  const months = Math.round(d / 30.44);
  if (months < 18) return `in ${months} months`;
  return `in ${Math.round(months / 12)} years`;
}

export interface ReleaseText {
  /** What the Released cell shows: a year for out games, a full date, a note, or null when nothing is known. */
  text: string | null;
  /** "in 3 months", only for an exact future date. */
  relative: string | null;
  /** The full wording when `text` is shortened ("To be announced" shows as "TBA"), for a tooltip. */
  full?: string | null;
}

const TBA = /^(to be announced|tba|tbd|to be determined|coming soon)$/i;
/** Steam's note, with the "to be announced" family shortened to "TBA" so it fits the narrow column. */
const shortNote = (note: string): ReleaseText => (TBA.test(note) && !/^coming soon$/i.test(note) ? { text: "TBA", relative: null, full: note } : { text: note, relative: null });

/** The Released cell and card text. Out games keep the plain year; announced dates are written out; the rest use Steam's note. */
export function releaseText(g: ReleaseFacts, today: string = todayIso()): ReleaseText {
  const sec = releaseSection(g, today);
  const none = { relative: null };
  const note = g.releaseNote?.trim();
  if (sec === "date" && g.releaseDate) return { text: longDate(g.releaseDate), relative: relativeUntil(g.releaseDate, today) };
  if (sec === "soon") return note ? shortNote(note) : { ...none, text: g.year != null ? String(g.year) : "TBA", full: g.year != null ? null : "To be announced" };
  if (sec === "early" && g.releaseDate && g.releaseDate > today) return { text: longDate(g.releaseDate), relative: relativeUntil(g.releaseDate, today) };
  if (sec === "early" && g.year == null && g.releaseNote?.trim()) return shortNote(g.releaseNote!.trim());
  return { ...none, text: g.year != null ? String(g.year) : null };
}

/** Sort key for the Released column: the exact date when known, else the year, so dates and years sit in one order. */
export const releaseSortKey = (g: ReleaseFacts): string | null => g.releaseDate ?? (g.year != null ? `${g.year}-12-31` : null);

/**
 * Sort key for the Title column. Inside "Date announced" the rows come soonest first by default, because the default sort is
 * Title A to Z and that section's key is its date. Any other column the user picks sorts by its own key instead.
 */
export const titleSortKey = (g: ReleaseFacts & { title: string }, today?: string): string =>
  releaseSection(g, today) === "date" && g.releaseDate ? `${g.releaseDate} ${g.title.toLowerCase()}` : g.title.toLowerCase();

/** True when the best price equals the lowest price ever seen (and isn't one you typed in). */
export const atLowestEver = (p: { currentMinor: number | null; lowestMinor: number | null; overrideMinor: number | null }): boolean =>
  p.overrideMinor == null && p.currentMinor != null && p.lowestMinor != null && p.currentMinor <= p.lowestMinor;

export const GROUP_LABEL: Record<GroupBy, string> = { status: "Release status", decade: "Decade", none: "None" };

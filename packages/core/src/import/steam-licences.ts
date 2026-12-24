/**
 * Reads text copied from Steam's "Licenses and product key activations" page. Pure: no network, no storage, and
 * linear in the length of the paste (lines and tabs are split once; every pattern runs on one short, anchored field).
 *
 * Two copy shapes are accepted: one table row per line with tabs between the cells, or one cell per line. Columns are
 * found by the header row when there is one (browser extensions add columns of their own, which are ignored).
 */
import { isIsoDate } from "../dates.ts";
import { titleKey } from "../titles.ts";

export const MAX_LICENCE_BYTES = 1_000_000;
export const MAX_LICENCE_ROWS = 5_000;
const MAX_NAME = 300;

export type DateOrder = "dmy" | "mdy";
export type LicenceSkip = "demo" | "free-weekend";

export interface LicenceRow {
  /** yyyy-mm-dd. */
  date: string;
  /** As on the page, without the glued "Remove" link. */
  name: string;
  /** "Steam Store", "Retail", "Complimentary" …; empty when the copy has none. */
  method: string;
  /** Demos and free weekends are not purchases. */
  skip: LicenceSkip | null;
}

export interface ParsedLicences {
  rows: LicenceRow[];
  /** Non-empty lines that aren't part of a licence: page headings, links, anything unreadable. */
  ignoredLines: number;
  /** The first date that fits both day-first and month-first; set only while no order was given (rows is then empty). */
  ambiguousDate: string | null;
  /** More than {@link MAX_LICENCE_ROWS} licences. */
  tooMany: boolean;
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11,
  dec: 12, december: 12,
};
const METHODS = new Set(["steam store", "retail", "complimentary", "gift/guest pass", "gift", "guest pass"]);
const isMethod = (s: string) => METHODS.has(s.toLowerCase());

type ReadDate = { iso: string } | { ambiguous: true } | null;

function iso(y: number, m: number, d: number): ReadDate {
  const s = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return isIsoDate(s) ? { iso: s } : null;
}

/** One whole field as a date: "12 Dec, 2026", "Dec 12, 2026", "2026-12-12" or numbers in an order. */
export function readLicenceDate(field: string, order?: DateOrder): ReadDate {
  if (field.length < 6 || field.length > 30) return null;
  let m = /^(\d{1,2}) ([A-Za-z]{3,9})\.?,? (\d{4})$/.exec(field);
  if (m) return MONTHS[m[2]!.toLowerCase()] ? iso(Number(m[3]), MONTHS[m[2]!.toLowerCase()]!, Number(m[1])) : null;
  m = /^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})$/.exec(field);
  if (m) return MONTHS[m[1]!.toLowerCase()] ? iso(Number(m[3]), MONTHS[m[1]!.toLowerCase()]!, Number(m[2])) : null;
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(field);
  if (m) return iso(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})([./-])(\d{1,2})\2(\d{4})$/.exec(field);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[3]);
  const y = Number(m[4]);
  if (a <= 12 && b <= 12 && a !== b) {
    if (!order) return { ambiguous: true };
    return order === "dmy" ? iso(y, b, a) : iso(y, a, b);
  }
  return a > 12 || a === b ? iso(y, b, a) : iso(y, a, b);
}

/** Free licences have the page's "Remove" link glued to the front of the name. */
function stripRemoveLink(name: string, method: string): string {
  return method.toLowerCase() === "complimentary" ? name.replace(/^Remove(?=[\p{Lu}\p{Nd}])/u, "") : name;
}

export function licenceSkipReason(name: string, method: string): LicenceSkip | null {
  if (/\bfree weekend\b/i.test(name)) return "free-weekend";
  if (/\bdemo(?: version)?\)?$/i.test(name)) return "demo";
  if (/\bdemo\b/i.test(name) && method.toLowerCase() === "complimentary") return "demo";
  return null;
}

interface Header {
  date: number;
  item: number;
  method: number;
  size: number;
}

export function parseSteamLicences(text: string, order?: DateOrder): ParsedLicences {
  const lines = text.split(/\r\n|\r|\n/).map((l) => l.split("\t").map((c) => c.replace(/\s+/g, " ").trim()));
  const used = new Uint8Array(lines.length);
  const rows: LicenceRow[] = [];
  let header: Header | null = null;
  let ambiguousDate: string | null = null;
  let tooMany = false;

  for (let i = 0; i < lines.length; i++) {
    const cells = lines[i]!;
    const first = cells.findIndex((c) => c !== "");
    if (first < 0) {
      used[i] = 1;
      continue;
    }
    const lower = cells.length > 1 ? cells.map((c) => c.toLowerCase()) : null;
    if (lower?.includes("date") && lower.includes("item")) {
      header = { date: lower.indexOf("date"), item: lower.indexOf("item"), method: lower.indexOf("acquisition method"), size: cells.length };
      used[i] = 1;
      continue;
    }
    // A header copied one cell per line.
    if (cells.length === 1 && /^(date|item|acquisition method|steamdb)$/i.test(cells[0]!)) {
      used[i] = 1;
      continue;
    }
    const dateCell = cells[first]!;
    const date = readLicenceDate(dateCell, order);
    if (!date) continue;

    let name = "";
    let method = "";
    let end = i; // last line that belongs to this licence
    const rest = cells.slice(first + 1).filter((c) => c !== "" && c.toLowerCase() !== "remove");
    if (header && cells.length === header.size && first === header.date && cells[header.item] && cells[header.item]!.toLowerCase() !== "remove") {
      name = cells[header.item]!;
      method = header.method >= 0 ? cells[header.method]! : "";
    } else if (rest.length >= 2) {
      name = rest[0]!;
      method = rest[rest.length - 1]!;
    } else {
      // One cell per line: the name, perhaps a column we don't need, then the method.
      const tokens = [...rest];
      let nameLine = i;
      let j = i + 1;
      method = tokens.slice(1).find(isMethod) ?? "";
      for (; !method && j < lines.length && tokens.length < 5; j++) {
        const next = lines[j]!.filter((c) => c !== "");
        if (next.length === 0) continue;
        if (readLicenceDate(next[0]!, order)) break;
        const had = tokens.length;
        for (const c of next) if (c.toLowerCase() !== "remove") tokens.push(c);
        if (had === 0 && tokens.length > 0) nameLine = j;
        method = tokens.slice(1).find(isMethod) ?? "";
      }
      name = tokens[0] ?? "";
      // Without a method, only the name is taken: what follows may be the page's footer.
      end = method ? j - 1 : nameLine;
    }
    if (!name) continue;
    for (let k = i; k <= end; k++) used[k] = 1;
    if ("ambiguous" in date) {
      ambiguousDate ??= dateCell;
      continue;
    }
    if (rows.length >= MAX_LICENCE_ROWS) {
      tooMany = true;
      break;
    }
    const clean = stripRemoveLink(name, method).slice(0, MAX_NAME);
    rows.push({ date: date.iso, name: clean, method: method.slice(0, 60), skip: licenceSkipReason(clean, method) });
    i = end;
  }

  let ignoredLines = 0;
  for (let i = 0; i < lines.length; i++) if (!used[i] && lines[i]!.some((c) => c !== "")) ignoredLines++;
  return { rows: ambiguousDate ? [] : rows, ignoredLines, ambiguousDate, tooMany };
}

const REGION = /\s?\((?:row|ww|eu|us|uk|na|cis|latam|sea|anz|asia|global|europe|worldwide|region[ -]free)\)$/i;
const FORMAT = /\s?\[(?:digital|physical|pc|steam|key|download|retail|online|row|ww|eu|us)\]$/i;

/**
 * The name without what a shop or a box adds to it: ® ™, region and format tags, "- Retail",
 * "Steam Store and Retail Key" and "Day 1 … Edition". Edition names stay (see {@link stripLicenceEdition}).
 */
export function cleanLicenceName(name: string): string {
  let out = name.slice(0, MAX_NAME).replace(/[\u2122\u00ae\u00a9\u2120]/g, "").replace(/\s+/g, " ").trim();
  // Tags come in any order ("… - Retail - [Digital] (RoW)"), so peel until nothing more comes off.
  for (let i = 0; i < 8; i++) {
    const next = out
      .replace(REGION, "")
      .replace(FORMAT, "")
      .replace(/ [-\u2013\u2014] retail$/i, "")
      .replace(/(?: [-\u2013\u2014])? steam store and retail key$/i, "")
      .replace(/(?: [-\u2013\u2014:]|:)? day (?:1|one)\b[^[\]()]{0,40}?\bedition$/i, "")
      .replace(/ ?[-\u2013\u2014:]$/, "")
      .trim();
    if (next === out || !next) break;
    out = next;
  }
  return out;
}

const EDITION_SUFFIX = /(?:(?: ?[-\u2013\u2014:])? (?:digital deluxe|ultimate|legacy|deluxe) edition|(?: [-\u2013\u2014]|:) (?:premium|collector['\u2019]?s|steelbook|limited|standard|gold|complete|definitive|special|launch) edition)$/i;

/** The cleaned name without its edition ("Title - Ultimate Edition" → "Title"). */
export function stripLicenceEdition(cleaned: string): string {
  return cleaned.replace(EDITION_SUFFIX, "").trim() || cleaned;
}

/** Season passes, soundtracks and the like never set a game's date. */
export function isAddOnLicence(name: string): boolean {
  return /\b(?:season pass|expansion pass|expansion|soundtrack|ost|art ?book|dlc|add-?on|upgrade|bonus content|skin pack|costume pack|cosmetic pack|wallpapers?)\b/i.test(name);
}

/** Where a game you add from the licence list goes. */
export type LicenceAddStatus = "backlog" | "playing" | "completed";

/** Two titles with this key are the same game when adding from the licence list: case, spacing and ™®© ignored. */
export function licenceTitleKey(title: string): string {
  return titleKey(title.replace(/[\u2122\u00ae\u00a9\u2120]/g, ""));
}

const ADDED_TO: Record<LicenceAddStatus, string> = { backlog: "to your backlog", playing: "to Now playing", completed: "to Completed" };

/** What the log and the toast say once games were added; `dated` counts the "Got it on" dates set by the same change. */
export function licenceAddSummary(added: { title: string; status: LicenceAddStatus }[], dated: number): string {
  const what = added.length === 1 ? `${added[0]!.title.trim()} ${ADDED_TO[added[0]!.status]}` : `${added.length} games`;
  const dates = dated ? ` and set "Got it on" for ${dated} ${dated === 1 ? "game" : "games"}` : "";
  return `Added ${what} from your Steam licences${dates}`;
}

export type LicenceDateCheck = "ok" | "already" | "wishlist" | "after-added" | "after-play";

/**
 * Whether setting "Got it on" to `date` is safe to tick by default. A wishlist game's date is the day you wanted it
 * (`onWishlist`). An owned game that still has that day (`wishlistDate`) may well get a later one.
 */
export function licenceDateCheck(date: string, addedOn: string | null, firstPlayedOn: string | null, about: { onWishlist?: boolean; wishlistDate?: boolean } = {}): LicenceDateCheck {
  if (addedOn === date) return "already";
  if (about.onWishlist) return "wishlist";
  if (firstPlayedOn && date > firstPlayedOn) return "after-play";
  if (addedOn && date > addedOn && !about.wishlistDate) return "after-added";
  return "ok";
}

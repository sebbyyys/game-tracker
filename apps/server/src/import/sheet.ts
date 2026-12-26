/**
 * Re-runnable importer for a fresh Google Sheets export (File → Download → .xlsx, or one .csv per tab).
 * Produces a SeedFile-shaped object (same format as seed-data.json) for core's planSeedImport.
 *
 * Libraries:
 *  - `read-excel-file` for .xlsx: small, actively maintained, pure JS (no native deps), reads every tab and returns
 *    typed cells (string/number/boolean/Date, with date/time-formatted cells already turned into Dates).
 *    The npm `xlsx` (SheetJS) package is avoided because its npm releases are stale (newer ones live off-registry).
 *  - `papaparse` for .csv: the de-facto robust CSV parser (quotes, embedded newlines, BOM-free input).
 *
 * Columns are mapped by header name (case/space/punctuation-insensitive, with synonyms), so reordered or extra
 * columns don't matter. Unknown headers (computed columns like "Pick Score", "Rank", "Progress %") are reported in
 * `ignoredColumns` and otherwise ignored. Unreadable values become blank with a line in `rowWarnings`.
 */
import Papa from "papaparse";
import readXlsxFile from "read-excel-file/node";
import {
  ACHIEVEMENT_STATUSES,
  ACHIEVEMENT_TYPES,
  GAME_TYPES,
  LOOKUP_STATUSES,
  PRIORITIES,
  MAX_MONEY_MINOR,
  RECOMMEND,
  TARGETS,
  cleanCurrency,
  normalizeNames,
  parseDuration,
  parseMoney,
  type SeedFile,
} from "@gt/core/server";

export type SheetTab = "Backlog" | "Now Playing" | "Completed" | "Achievements" | "Lookup";
export const SHEET_TABS: readonly SheetTab[] = ["Backlog", "Now Playing", "Completed", "Achievements", "Lookup"];

export interface SheetExportFile {
  name: string;
  data: Uint8Array;
}

export interface SheetParseResult {
  seed: SeedFile;
  /** Headers present in the sheet that the importer doesn't use, per tab. */
  ignoredColumns: Partial<Record<SheetTab, string[]>>;
  /** Plain-language notes about skipped rows and unreadable values. */
  rowWarnings: string[];
  /** Tabs that were found and read. */
  tabs: SheetTab[];
}

export class SheetImportError extends Error {}

type Cell = string | number | boolean | Date | null;
type Row = Cell[];

// ---------------------------------------------------------------------------------------------------------------
// Header and tab normalisation

/** "HLTB Main+Extra" → "hltbmainplusextra", "100%'d" → "100pctd", "Rarity %" → "raritypct". */
export function normalizeHeader(h: string): string {
  return h
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\+/g, "plus")
    .replace(/%/g, "pct")
    .replace(/[^a-z0-9]+/g, "");
}

const TAB_ALIASES: Record<SheetTab, string[]> = {
  Backlog: ["backlog"],
  "Now Playing": ["nowplaying", "playing", "currentlyplaying"],
  Completed: ["completed", "finished", "beaten"],
  Achievements: ["achievements", "achievement"],
  Lookup: ["lookup", "hltblookup", "lookupqueue"],
};
const IGNORED_TABS = ["dashboard", "settings", "stats", "readme", "instructions"];

/** Which tab a sheet/file name refers to: "Game Tracker - Now Playing.csv" → "Now Playing". */
export function tabFromName(name: string): SheetTab | "ignored" | null {
  const base = name.replace(/^.*[\\/]/, "").replace(/\.(csv|tsv|txt)$/i, "");
  const candidates = [base.split(/\s+-\s+/).at(-1) ?? base, base];
  for (const c of candidates) {
    const n = normalizeHeader(c);
    for (const tab of SHEET_TABS) if (TAB_ALIASES[tab].includes(n)) return tab;
    if (IGNORED_TABS.includes(n)) return "ignored";
  }
  // Fallback: name ends with a tab name ("gametracker_nowplaying").
  const n = normalizeHeader(base);
  for (const tab of SHEET_TABS) if (TAB_ALIASES[tab].some((a) => n.endsWith(a))) return tab;
  if (IGNORED_TABS.some((t) => n.endsWith(t))) return "ignored";
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Value conversion

const BLANKS = new Set(["", "-", "—", "–", "n/a", "na", "#n/a", "none", "null"]);
const isBlank = (c: Cell): boolean => c == null || (typeof c === "string" && BLANKS.has(c.trim().toLowerCase()));

type Conv<T> = { ok: true; value: T | null } | { ok: false };
const ok = <T>(value: T | null): Conv<T> => ({ ok: true, value });
const bad: { ok: false } = { ok: false };

const DAY_MS = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");
const isoFromUtc = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

function validYmd(y: number, m: number, d: number): string | null {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return isoFromUtc(dt);
}

/** Sheets/Excel serial day number (days since 1899-12-30) → ISO date. */
function isoFromSerial(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 1 || serial > 150_000) return null;
  return isoFromUtc(new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * DAY_MS));
}

/**
 * A Date that read-excel-file produced for a time/duration-formatted cell, back to its serial day number.
 * read-excel-file maps serial s to 1899-12-31 + s for s < 60 (it compensates for Excel's fake 29 Feb 1900),
 * and to 1899-12-30 + s afterwards; we invert that. A Date from a reader that uses the plain 1899-12-30 epoch
 * for small values would come out negative, so fall back to that epoch then.
 */
function serialFromDate(d: Date): number {
  const days = d.getTime() / DAY_MS; // days since 1970-01-01
  const s = days + 25_568;
  if (s >= 0 && s < 60) return s;
  return days + 25_569;
}

export function toDate(c: Cell): Conv<string> {
  if (isBlank(c)) return ok(null);
  if (c instanceof Date) return Number.isNaN(c.getTime()) ? bad : ok(isoFromUtc(c));
  if (typeof c === "number") {
    const iso = isoFromSerial(c);
    return iso ? ok(iso) : bad;
  }
  if (typeof c !== "string") return bad;
  const s = c.trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/.exec(s);
  if (m) {
    const iso = validYmd(Number(m[1]), Number(m[2]), Number(m[3]));
    return iso ? ok(iso) : bad;
  }
  // UK order: dd/mm/yyyy (also dd.mm.yyyy and dd-mm-yyyy), optional time after it.
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[ ,T].*)?$/.exec(s);
  if (m) {
    const iso = validYmd(Number(m[3]), Number(m[2]), Number(m[1]));
    return iso ? ok(iso) : bad;
  }
  if (/^\d+(\.\d+)?$/.test(s)) {
    const iso = isoFromSerial(Number(s));
    return iso ? ok(iso) : bad;
  }
  return bad;
}

/**
 * Durations → integer minutes.
 *  - Date (a duration/time-formatted xlsx cell): its serial day fraction × 1440.
 *  - number: hours (an unformatted number can't be told apart from a day fraction, and the sheet's HLTB columns
 *    hold hours).
 *  - text: "23h 50m", "23:50", "23:50:00" (Sheets' CSV form of a duration), "23.5" (hours) via parseDuration.
 */
export function toDuration(c: Cell): Conv<number> {
  if (isBlank(c)) return ok(null);
  if (c instanceof Date) {
    if (Number.isNaN(c.getTime())) return bad;
    const minutes = Math.round(serialFromDate(c) * 1440);
    return minutes >= 0 ? ok(minutes) : bad;
  }
  if (typeof c === "number") {
    const r = parseDuration(c);
    return r.ok ? ok(r.minutes) : bad;
  }
  if (typeof c !== "string") return bad;
  let s = c.trim().replace(/(?<=\d),(?=\d{3}(?!\d))/g, ""); // "2,118h 52m" thousands separators
  const hms = /^(\d+):([0-5]\d):([0-5]\d)(?:\.\d+)?$/.exec(s);
  if (hms) return ok(Number(hms[1]) * 60 + Number(hms[2]) + Math.round(Number(hms[3]) / 60));
  s = s.replace(/\s*(hours?|hrs?)\.?$/i, "h");
  const r = parseDuration(s);
  return r.ok ? ok(r.minutes) : bad;
}

const TRUE_WORDS = new Set(["true", "yes", "y", "1", "✓", "✔", "✔️", "☑", "☑️", "✅", "checked", "x"]);
const FALSE_WORDS = new Set(["false", "no", "n", "0", "✗", "✘", "☐", "❌", "unchecked"]);

export function toBool(c: Cell): Conv<boolean> {
  if (c == null) return ok(null);
  if (typeof c === "boolean") return ok(c);
  if (typeof c === "number") return c === 1 ? ok(true) : c === 0 ? ok(false) : bad;
  if (c instanceof Date) return bad;
  const s = c.trim().toLowerCase();
  if (TRUE_WORDS.has(s)) return ok(true);
  if (FALSE_WORDS.has(s)) return ok(false);
  if (BLANKS.has(s)) return ok(null);
  return bad;
}

function toNumber(c: Cell): Conv<number> {
  if (isBlank(c)) return ok(null);
  if (typeof c === "number") return Number.isFinite(c) ? ok(c) : bad;
  if (typeof c !== "string") return bad;
  const s = c.trim().replace(/(?<=\d),(?=\d{3}(?!\d))/g, "").replace(",", ".");
  return /^-?\d+(\.\d+)?$/.test(s) ? ok(Number(s)) : bad;
}

/** What was paid: a number, "19.99", "\u00a319,99" or "Free". A symbol or code beside the amount names the currency. */
function toMoney(c: Cell): Conv<{ minor: number; currency: string | null }> {
  if (isBlank(c)) return ok(null);
  if (typeof c === "number") return c >= 0 && c * 100 <= MAX_MONEY_MINOR ? ok({ minor: Math.round(c * 100), currency: null }) : bad;
  if (typeof c !== "string") return bad;
  const s = c.trim();
  if (s.toLowerCase() === "free") return ok({ minor: 0, currency: null });
  const r = parseMoney(s);
  if (!r.ok) return bad;
  return ok({ minor: r.minor, currency: s.includes("\u00a3") ? "GBP" : s.includes("\u20ac") ? "EUR" : cleanCurrency(s.replace(/[^a-z]/gi, "")) });
}

function toCurrency(c: Cell): Conv<string> {
  if (isBlank(c)) return ok(null);
  const code = cleanCurrency(String(c));
  return code ? ok(code) : bad;
}

/** "Alex, Sam" or "Alex; Sam" (as the app exports it). */
function toNames(c: Cell): Conv<string[]> {
  if (isBlank(c)) return ok(null);
  try {
    return ok(normalizeNames(String(c).split(/[;,]/)));
  } catch {
    return bad;
  }
}

/** Percent cell: "5%" → 5, number → kept (fractions are scaled per column, see scalePercentColumn). */
function toPercentRaw(c: Cell): Conv<{ value: number; explicit: boolean }> {
  if (isBlank(c)) return ok(null);
  if (typeof c === "string" && /%\s*$/.test(c)) {
    const n = toNumber(c.replace(/%\s*$/, ""));
    return n.ok && n.value != null ? ok({ value: n.value, explicit: true }) : bad;
  }
  const n = toNumber(c);
  return n.ok ? ok(n.value == null ? null : { value: n.value, explicit: false }) : bad;
}

function toYear(c: Cell): Conv<number> {
  if (isBlank(c)) return ok(null);
  if (c instanceof Date) return ok(c.getUTCFullYear());
  const n = toNumber(c);
  if (n.ok && n.value != null && Number.isInteger(n.value) && n.value >= 1950 && n.value <= 2100) return ok(n.value);
  if (typeof c === "string") {
    const d = toDate(c);
    if (d.ok && d.value) return ok(Number(d.value.slice(0, 4)));
  }
  return bad;
}

function toText(c: Cell): Conv<string> {
  if (isBlank(c)) return ok(null);
  if (c instanceof Date) return ok(isoFromUtc(c));
  return ok(String(c).trim());
}

/** Case/space/punctuation-insensitive match to one of `values`, plus extra aliases. */
function enumOf<T extends string>(values: readonly T[], aliases: Record<string, T> = {}) {
  const table = new Map<string, T>();
  for (const v of values) table.set(normalizeHeader(v), v);
  for (const [k, v] of Object.entries(aliases)) table.set(normalizeHeader(k), v);
  return (c: Cell): Conv<T> => {
    if (isBlank(c)) return ok(null);
    const hit = table.get(normalizeHeader(String(c)));
    return hit ? ok(hit) : bad;
  };
}

const toPriority = enumOf(PRIORITIES, { hi: "High", med: "Medium", mid: "Medium", lo: "Low" });
const toGameType = enumOf(GAME_TYPES, { "base game": "Game", base: "Game", expansion: "DLC" });
const toTarget = enumOf(TARGETS, {
  completionist: "100%",
  "100 percent": "100%",
  "main + extra": "Main+Extra",
  "main+extras": "Main+Extra",
  "main + extras": "Main+Extra",
  extra: "Main+Extra",
  extras: "Main+Extra",
  "main story": "Main",
  story: "Main",
});
const toRecommend = enumOf(RECOMMEND, { y: "Yes", n: "No", true: "Yes", false: "No", "✓": "Yes", "✔": "Yes", "?": "Maybe" });
const toAchType = enumOf(ACHIEVEMENT_TYPES, { game: "Base", "base game": "Base", expansion: "DLC" });
const toAchStatus = enumOf(ACHIEVEMENT_STATUSES, {
  yes: "Unlocked",
  true: "Unlocked",
  done: "Unlocked",
  "✓": "Unlocked",
  "✔": "Unlocked",
  no: "Locked",
  false: "Locked",
});
const toLookupStatus = enumOf(LOOKUP_STATUSES, { notfound: "Not Found", missing: "Not Found", dup: "Duplicate" });

// ---------------------------------------------------------------------------------------------------------------
// Tab specifications

export type Kind = "text" | "title" | "duration" | "date" | "bool" | "year" | "int" | "percent" | "enum" | "money" | "currency" | "names";
export interface FieldSpec {
  field: string;
  headers: string[];
  kind: Kind;
  enumConv?: (c: Cell) => Conv<string>;
}

const H_MAIN = ["HLTB Main", "Main", "HLTB Main Story", "Main Story"];
const H_EXTRA = ["HLTB Main+Extra", "HLTB Main + Extra", "Main + Extra", "Main+Extra", "Extra", "HLTB Extra", "HLTB Main + Extras"];
const H_100 = ["HLTB Completionist", "Completionist", "HLTB 100%", "100%"];
const PRICE: FieldSpec[] = [
  { field: "paid", headers: ["Paid", "Price Paid", "Cost"], kind: "money" },
  { field: "currency", headers: ["Currency"], kind: "currency" },
];
const PLAYED_WITH: FieldSpec = { field: "playedWith", headers: ["Played With", "Played With Who"], kind: "names" };

export const SPECS: Record<SheetTab, FieldSpec[]> = {
  Backlog: [
    { field: "title", headers: ["Title", "Game", "Name"], kind: "title" },
    { field: "releaseYear", headers: ["Release Year", "Year", "Released"], kind: "year" },
    { field: "playedBefore", headers: ["Played Before", "Played"], kind: "bool" },
    { field: "owned", headers: ["Owned", "Own"], kind: "bool" },
    { field: "type", headers: ["Type"], kind: "enum", enumConv: toGameType },
    { field: "platform", headers: ["Platform"], kind: "text" },
    { field: "genre", headers: ["Genre"], kind: "text" },
    { field: "hltbMainMin", headers: H_MAIN, kind: "duration" },
    { field: "hltbExtraMin", headers: H_EXTRA, kind: "duration" },
    { field: "hltbCompletionistMin", headers: H_100, kind: "duration" },
    { field: "priority", headers: ["Priority"], kind: "enum", enumConv: toPriority },
    { field: "added", headers: ["Added", "Date Added", "Added On"], kind: "date" },
    { field: "notes", headers: ["Notes", "Note"], kind: "text" },
    { field: "finishedFlag", headers: ["Finished", "Done", "Completed"], kind: "bool" },
    { field: "backloggdUrl", headers: ["Backloggd", "Backloggd URL", "Backloggd Link"], kind: "text" },
    { field: "hltbUrl", headers: ["HLTB URL", "HLTB Link", "HowLongToBeat"], kind: "text" },
    ...PRICE,
  ],
  "Now Playing": [
    { field: "title", headers: ["Game", "Title", "Name"], kind: "title" },
    { field: "platform", headers: ["Platform"], kind: "text" },
    { field: "target", headers: ["Target", "Goal"], kind: "enum", enumConv: toTarget },
    { field: "started", headers: ["Started", "Start Date", "Date Started", "Started On"], kind: "date" },
    { field: "hoursStartedAtMin", headers: ["Hours at Start", "Hours Started At", "Started At", "Start Hours"], kind: "duration" },
    { field: "hoursPlayedMin", headers: ["Hours Played", "Played", "Hours", "Time Played"], kind: "duration" },
    { field: "hltbMainMin", headers: H_MAIN, kind: "duration" },
    { field: "hltbExtraMin", headers: H_EXTRA, kind: "duration" },
    { field: "hltbCompletionistMin", headers: H_100, kind: "duration" },
    { field: "currentArea", headers: ["Current Area", "Progress", "Area", "Chapter"], kind: "text" },
    { field: "lastPlayed", headers: ["Last Played", "Last Played On"], kind: "date" },
    { field: "notes", headers: ["Notes", "Note"], kind: "text" },
    { field: "backloggdUrl", headers: ["Backloggd", "Backloggd URL"], kind: "text" },
    { field: "hltbUrl", headers: ["HLTB URL", "HLTB Link"], kind: "text" },
    ...PRICE,
    PLAYED_WITH,
  ],
  Completed: [
    { field: "title", headers: ["Game", "Title", "Name"], kind: "title" },
    { field: "platform", headers: ["Platform"], kind: "text" },
    { field: "started", headers: ["Started", "Start Date", "Date Started", "Started On"], kind: "date" },
    { field: "completedOn", headers: ["Date Completed", "Completed On", "Date", "Completed", "Finished On"], kind: "date" },
    { field: "hoursPlayedMin", headers: ["Hours Played", "Hours", "Played", "Time Played"], kind: "duration" },
    { field: "hltbMainMin", headers: H_MAIN, kind: "duration" },
    { field: "hltbExtraMin", headers: H_EXTRA, kind: "duration" },
    { field: "hltbCompletionistMin", headers: ["HLTB Completionist", "Completionist", "HLTB 100%"], kind: "duration" },
    { field: "score", headers: ["Score", "Rating"], kind: "int" },
    { field: "hundredPercent", headers: ["100%'d", "100%", "100% Done", "Hundred Percent", "100 Percent"], kind: "bool" },
    { field: "recommend", headers: ["Recommend", "Recommended", "Would Recommend"], kind: "enum", enumConv: toRecommend },
    { field: "notes", headers: ["Notes", "Note"], kind: "text" },
    { field: "backloggdUrl", headers: ["Backloggd", "Backloggd URL"], kind: "text" },
    ...PRICE,
    PLAYED_WITH,
  ],
  Achievements: [
    { field: "game", headers: ["Game", "Title"], kind: "title" },
    { field: "name", headers: ["Achievement", "Name", "Achievement Name"], kind: "text" },
    { field: "description", headers: ["Description"], kind: "text" },
    { field: "type", headers: ["Type"], kind: "enum", enumConv: toAchType },
    { field: "status", headers: ["Status", "State"], kind: "enum", enumConv: toAchStatus },
    { field: "unlockedOn", headers: ["Unlocked", "Unlocked Date", "Unlocked On", "Date Unlocked", "Date"], kind: "date" },
    { field: "rarityPct", headers: ["Rarity", "Rarity %", "Rarity Pct", "Global %"], kind: "percent" },
    { field: "notes", headers: ["Notes", "Note"], kind: "text" },
  ],
  Lookup: [
    { field: "name", headers: ["Game", "Name", "Title"], kind: "title" },
    { field: "status", headers: ["Status"], kind: "enum", enumConv: toLookupStatus },
    { field: "hltbMainMin", headers: H_MAIN, kind: "duration" },
    { field: "hltbExtraMin", headers: H_EXTRA, kind: "duration" },
    { field: "hltbCompletionistMin", headers: H_100, kind: "duration" },
    { field: "matchedAs", headers: ["Matched As", "Matched", "Match Title"], kind: "text" },
    { field: "matchPct", headers: ["Match %", "Match Pct", "Match", "Match Percent", "Similarity"], kind: "percent" },
    { field: "notes", headers: ["Notes", "Note"], kind: "text" },
  ],
};

interface HeaderMap {
  headerRow: number;
  columns: Map<number, FieldSpec>;
  /** field → header text as written in the sheet (for messages). */
  names: Map<string, string>;
  ignored: string[];
}

function mapHeaders(tab: SheetTab, header: Row): Omit<HeaderMap, "headerRow"> & { titleFound: boolean } {
  const specs = SPECS[tab];
  const lookup = new Map<string, FieldSpec>();
  for (const spec of specs) for (const h of spec.headers) if (!lookup.has(normalizeHeader(h))) lookup.set(normalizeHeader(h), spec);
  const columns = new Map<number, FieldSpec>();
  const names = new Map<string, string>();
  const ignored: string[] = [];
  header.forEach((cell, i) => {
    if (cell == null) return;
    const raw = (cell instanceof Date ? isoFromUtc(cell) : String(cell)).trim();
    if (raw === "") return;
    const spec = lookup.get(normalizeHeader(raw));
    if (spec && !names.has(spec.field)) {
      names.set(spec.field, raw);
      columns.set(i, spec);
    } else ignored.push(raw);
  });
  return { columns, names, ignored, titleFound: names.has(specs[0]!.field) };
}

/** The header row is the first of the top 10 rows that names the title column and at least one other known column. */
function findHeader(tab: SheetTab, rows: Row[]): HeaderMap | null {
  for (let r = 0; r < Math.min(rows.length, 10); r++) {
    const m = mapHeaders(tab, rows[r] ?? []);
    if (m.titleFound && m.columns.size >= 2) return { headerRow: r, columns: m.columns, names: m.names, ignored: m.ignored };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Tab parsing

type SeedRow = Record<string, unknown>;

function convert(spec: FieldSpec, cell: Cell): Conv<unknown> {
  switch (spec.kind) {
    case "text":
    case "title":
      return toText(cell);
    case "duration":
      return toDuration(cell);
    case "date":
      return toDate(cell);
    case "bool":
      return toBool(cell);
    case "year":
      return toYear(cell);
    case "int": {
      const n = toNumber(typeof cell === "string" ? cell.replace(/\s*\/\s*10\s*$/, "") : cell);
      return n.ok && n.value != null ? ok(Math.round(n.value)) : n;
    }
    case "percent":
      return toPercentRaw(cell);
    case "enum":
      return spec.enumConv!(cell);
    case "money":
      return toMoney(cell);
    case "currency":
      return toCurrency(cell);
    case "names":
      return toNames(cell);
  }
}

const show = (c: Cell) => (c instanceof Date ? c.toISOString() : String(c));

function parseTab(tab: SheetTab, rows: Row[], warnings: string[]): { rows: SeedRow[]; ignored: string[] } {
  const header = findHeader(tab, rows);
  if (!header) {
    const what = tab === "Achievements" ? "Game" : tab === "Lookup" ? "Game/Name" : tab === "Backlog" ? "Title" : "Game";
    warnings.push(`${tab}: couldn't find a header row with a "${what}" column, so the tab was skipped.`);
    return { rows: [], ignored: [] };
  }
  const out: { row: SeedRow; line: number; label: string; percents: Record<string, { value: number; explicit: boolean }> }[] = [];
  const titleSpec = SPECS[tab][0]!;
  const col = (field: string) => header.names.get(field) ?? field;

  const titleCell = [...header.columns].find(([, s]) => s === titleSpec)?.[0];

  for (let r = header.headerRow + 1; r < rows.length; r++) {
    const cells = rows[r] ?? [];
    const line = r + 1; // 1-based sheet row
    const title = titleCell === undefined ? null : toText(cells[titleCell] ?? null);
    if (!title || !title.ok || title.value == null) {
      // Rows with an empty title are skipped; only mention it when the row has other content.
      const hasContent = cells.some((c, i) => i !== titleCell && header.columns.has(i) && !isBlank(c ?? null));
      if (hasContent) warnings.push(`${tab} row ${line}: no ${col(titleSpec.field)}, so the row was skipped.`);
      continue;
    }
    const label = title.value;
    const row: SeedRow = {};
    const percents: Record<string, { value: number; explicit: boolean }> = {};
    for (const [i, spec] of header.columns) {
      const cell = cells[i] ?? null;
      const conv = convert(spec, cell);
      if (!conv.ok) {
        // An "Unlocked" column may be a checkbox rather than a date.
        const flag = spec.field === "unlockedOn" ? toBool(cell) : bad;
        if (flag.ok) {
          if (flag.value != null) row.status ??= flag.value ? "Unlocked" : "Locked";
          continue;
        }
        warnings.push(`${tab} row ${line} ("${label}"): couldn't read ${col(spec.field)} "${show(cell)}"; left it blank.`);
        continue;
      }
      if (spec.kind === "percent") {
        if (conv.value != null) percents[spec.field] = conv.value as { value: number; explicit: boolean };
        continue;
      }
      if (conv.value != null) row[spec.field] = conv.value;
    }
    out.push({ row, line, label, percents });
  }

  // Percent columns: Sheets stores 5% as 0.05. If every unmarked number in a column is within 0..1, the column holds
  // fractions; otherwise it already holds percentages (e.g. 78.4).
  for (const spec of SPECS[tab].filter((s) => s.kind === "percent")) {
    const plain = out.map((o) => o.percents[spec.field]).filter((p): p is { value: number; explicit: boolean } => !!p && !p.explicit);
    const fractions = plain.length > 0 && plain.every((p) => p.value >= 0 && p.value <= 1);
    for (const o of out) {
      const p = o.percents[spec.field];
      if (!p) continue;
      const v = Math.round((p.explicit || !fractions ? p.value : p.value * 100) * 100) / 100;
      if (v < 0 || v > 100) {
        warnings.push(`${tab} row ${o.line} ("${o.label}"): ${col(spec.field)} ${v}% is out of range; left it blank.`);
        continue;
      }
      o.row[spec.field] = v;
    }
  }

  return { rows: finishRows(tab, out, warnings), ignored: header.ignored };
}

/** Per-tab fix-ups so the rows pass core's seed schema. */
function finishRows(tab: SheetTab, out: { row: SeedRow; line: number; label: string }[], warnings: string[]): SeedRow[] {
  const rows: SeedRow[] = [];
  for (const { row, line, label } of out) {
    // The amount and its currency travel together; a Currency column wins over a symbol beside the amount.
    const paid = row.paid as { minor: number; currency: string | null } | undefined;
    if (paid) Object.assign(row, { paidMinor: paid.minor, paidCurrency: row.currency ?? paid.currency });
    delete row.paid;
    delete row.currency;
    if (tab === "Completed") {
      if (row.completedOn == null) {
        warnings.push(`Completed row ${line} ("${label}"): no completion date, so the row was skipped.`);
        continue;
      }
      if (typeof row.score === "number" && (row.score < 1 || row.score > 10)) {
        warnings.push(`Completed row ${line} ("${label}"): score ${row.score} isn't between 1 and 10; left it blank.`);
        delete row.score;
      }
    }
    if (tab === "Achievements") {
      if (row.name == null) {
        warnings.push(`Achievements row ${line} ("${label}"): no achievement name, so the row was skipped.`);
        continue;
      }
      // An unlock date (or an "Unlocked" checkbox) without a status means it's unlocked.
      if (row.status == null && row.unlockedOn != null) row.status = "Unlocked";
    }
    rows.push(row);
  }
  return rows;
}

// ---------------------------------------------------------------------------------------------------------------
// File reading

function decodeText(data: Uint8Array): string {
  return new TextDecoder("utf-8").decode(data).replace(/^﻿/, "");
}

function readCsv(data: Uint8Array): Row[] {
  const parsed = Papa.parse<string[]>(decodeText(data), { skipEmptyLines: "greedy" });
  if (parsed.errors.length && parsed.data.length === 0) {
    throw new SheetImportError(`Couldn't read the CSV: ${parsed.errors[0]?.message ?? "unknown error"}.`);
  }
  return parsed.data.map((r) => r.map((c) => (c === "" ? null : c)));
}

const isXlsx = (f: SheetExportFile) => /\.xlsx$/i.test(f.name) || (f.data[0] === 0x50 && f.data[1] === 0x4b);

/**
 * Parse a Google Sheets export: one .xlsx (all tabs) or one or more .csv files (one per tab, tab taken from the
 * file name). Dashboard/Settings tabs are ignored. Throws SheetImportError when nothing usable is found.
 */
export async function parseSheetExport(files: SheetExportFile[]): Promise<SheetParseResult> {
  if (files.length === 0) throw new SheetImportError("No files to import.");
  const warnings: string[] = [];
  const tabs = new Map<SheetTab, { rows: Row[]; from: string }>();
  const add = (tab: SheetTab, rows: Row[], from: string) => {
    const prev = tabs.get(tab);
    if (prev) throw new SheetImportError(`Both "${prev.from}" and "${from}" look like the ${tab} tab. Import one of them.`);
    tabs.set(tab, { rows, from });
  };

  for (const file of files) {
    if (isXlsx(file)) {
      let sheets: { sheet: string; data: Row[] }[];
      try {
        sheets = (await readXlsxFile(Buffer.from(file.data.buffer, file.data.byteOffset, file.data.byteLength))) as {
          sheet: string;
          data: Row[];
        }[];
      } catch (e) {
        throw new SheetImportError(`Couldn't read "${file.name}" as an Excel file: ${(e as Error).message}`);
      }
      for (const s of sheets) {
        const tab = tabFromName(s.sheet);
        if (tab === "ignored") continue;
        if (tab === null) {
          warnings.push(`Skipped the "${s.sheet}" tab in ${file.name}: it isn't one of ${SHEET_TABS.join(", ")}.`);
          continue;
        }
        add(tab, s.data, `${file.name} › ${s.sheet}`);
      }
    } else {
      const tab = tabFromName(file.name);
      if (tab === "ignored") continue;
      if (tab === null) {
        warnings.push(
          `Skipped "${file.name}": couldn't tell which tab it is. Name CSV files after the tab, e.g. "Game Tracker - Backlog.csv".`,
        );
        continue;
      }
      add(tab, readCsv(file.data), file.name);
    }
  }

  if (tabs.size === 0) {
    throw new SheetImportError(`None of the files contain a ${SHEET_TABS.join(", ")} tab.`);
  }

  const seed: Record<string, unknown> = {
    meta: { source: "Google Sheets export", files: files.map((f) => f.name) },
  };
  const ignoredColumns: Partial<Record<SheetTab, string[]>> = {};
  const key: Record<SheetTab, string> = {
    Backlog: "backlog",
    "Now Playing": "nowPlaying",
    Completed: "completed",
    Achievements: "achievements",
    Lookup: "lookup",
  };
  for (const tab of SHEET_TABS) {
    const t = tabs.get(tab);
    if (!t) continue;
    const parsed = parseTab(tab, t.rows, warnings);
    seed[key[tab]] = parsed.rows;
    if (parsed.ignored.length) ignoredColumns[tab] = parsed.ignored;
  }

  return { seed: seed as SeedFile, ignoredColumns, rowWarnings: warnings, tabs: SHEET_TABS.filter((t) => tabs.has(t)) };
}

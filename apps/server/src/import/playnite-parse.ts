/**
 * Reads a Playnite library export. Pure functions, no database.
 *
 * Playnite itself has no export, so people use the "Library Exporter Advanced" add-on (CSV with configurable columns)
 * or a JSON exporter. Both are read by header name rather than position: headers are matched case-insensitively with
 * spaces and punctuation ignored, through the alias lists below. CSV may be separated by comma, semicolon, tab or pipe.
 * JSON may be an array of objects, or an object holding one such array.
 */
import { parseDuration } from "@gt/core";

export type PlayniteField =
  | "name"
  | "source"
  | "gameId"
  | "playtime"
  | "completion"
  | "releaseDate"
  | "platforms"
  | "genres"
  | "added"
  | "lastActivity"
  | "favorite"
  | "hidden"
  | "installed";

/** Accepted header names per field (compared after lowercasing and removing everything but letters and digits). */
export const HEADER_ALIASES: Record<PlayniteField, string[]> = {
  name: ["Name", "Title", "Game", "Game Name"],
  source: ["Source", "Library", "Sources", "Libraries"],
  gameId: ["GameId", "Game Id", "ID"],
  playtime: ["Playtime", "Play time", "PlaytimeSeconds", "Playtime Seconds", "Time Played", "Playtime Minutes", "Playtime Hours"],
  completion: ["CompletionStatus", "Completion Status", "Status"],
  releaseDate: ["ReleaseDate", "Release Date", "ReleaseYear", "Release Year"],
  platforms: ["Platforms", "Platform"],
  genres: ["Genres", "Genre"],
  added: ["Added", "Date Added"],
  lastActivity: ["LastActivity", "Last Activity", "Last Played"],
  favorite: ["Favorite", "Favourite"],
  hidden: ["Hidden"],
  installed: ["Installed", "IsInstalled"],
};

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9]+/g, "");
const ALIAS_LOOKUP = new Map<string, PlayniteField>();
for (const [field, names] of Object.entries(HEADER_ALIASES) as [PlayniteField, string[]][]) {
  // A name listed for one field is never reused for another; the first listing wins.
  for (const n of names) if (!ALIAS_LOOKUP.has(norm(n))) ALIAS_LOOKUP.set(norm(n), field);
}

export class PlayniteParseError extends Error {}

// ---------------------------------------------------------------------------------------------------------------
// Text to rows

const DELIMS = [",", ";", "\t", "|"] as const;

/** The delimiter that splits the header line into the most cells (quotes respected). Comma wins ties. */
export function sniffDelimiter(headerLine: string): string {
  let best = ",";
  let bestN = 0;
  for (const d of DELIMS) {
    let n = 0;
    let q = false;
    for (const ch of headerLine) {
      if (ch === '"') q = !q;
      else if (!q && ch === d) n++;
    }
    if (n > bestN) {
      best = d;
      bestN = n;
    }
  }
  return best;
}

/** RFC 4180 style parsing: quoted cells, doubled quotes, line breaks inside quotes. Blank lines are skipped. */
export function parseDelimited(text: string, delim: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  const endRow = () => {
    row.push(cell);
    cell = "";
    if (row.some((c) => c.trim() !== "")) rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += ch;
    } else if (ch === '"' && cell === "") q = true;
    else if (ch === delim) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRow();
    } else cell += ch;
  }
  if (cell !== "" || row.length > 0) endRow();
  return rows;
}

/** One JSON value as display text: lists are joined, objects use their Name. */
function flat(v: unknown): string {
  if (v == null) return "";
  if (Array.isArray(v)) return v.map(flat).filter(Boolean).join(", ");
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    const n = o.Name ?? o.name;
    return n != null ? flat(n) : "";
  }
  return String(v);
}

type RawRows = { headers: string[]; rows: Record<string, string>[]; format: "csv" | "json"; delimiter: string | null };

export function readRows(input: string): RawRows {
  const text = input.replace(/^﻿/, "");
  const first = text.trimStart()[0];
  if (first === "[" || first === "{") {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      throw new PlayniteParseError("That file looks like JSON but can't be read. Export it again from Playnite.");
    }
    let list: unknown = data;
    if (!Array.isArray(list) && list && typeof list === "object") {
      list = Object.values(list as object).find((v) => Array.isArray(v));
    }
    if (!Array.isArray(list)) throw new PlayniteParseError("The JSON should be a list of games.");
    const headers: string[] = [];
    const rows = list
      .filter((o): o is Record<string, unknown> => !!o && typeof o === "object" && !Array.isArray(o))
      .map((o) => {
        const r: Record<string, string> = {};
        for (const [k, v] of Object.entries(o)) {
          if (!headers.includes(k)) headers.push(k);
          r[k] = flat(v);
        }
        return r;
      });
    return { headers, rows, format: "json", delimiter: null };
  }
  // Excel-style "sep=;" first line.
  let body = text;
  let forced: string | null = null;
  const sep = /^sep=(.)\r?\n/i.exec(body);
  if (sep) {
    forced = sep[1]!;
    body = body.slice(sep[0].length);
  }
  const headerLine = body.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = forced ?? sniffDelimiter(headerLine);
  const cells = parseDelimited(body, delimiter);
  if (cells.length === 0) throw new PlayniteParseError("The file is empty.");
  const headers = cells[0]!.map((h) => h.trim());
  const rows = cells.slice(1).map((c) => {
    const r: Record<string, string> = {};
    headers.forEach((h, i) => {
      if (h) r[h] = (c[i] ?? "").trim();
    });
    return r;
  });
  return { headers, rows, format: "csv", delimiter };
}

// ---------------------------------------------------------------------------------------------------------------
// Values

export type PlaytimeUnit = "seconds" | "minutes" | "hours";

/**
 * Play time in minutes. Values with units ("12h 30m", "1:30:00") are read as written. A plain number takes the unit of
 * the column header when it names one (seconds, minutes, hours), otherwise it is seconds, Playnite's own unit; a plain
 * number with a decimal point can't sensibly be seconds, so it is read as hours.
 */
export function parsePlaytime(raw: string, headerUnit: PlaytimeUnit | null): { minutes: number; guessed: PlaytimeUnit | null } | null {
  const s = raw.trim();
  if (s === "") return null;
  const plain = /^\d+(?:[.,]\d+)?$/.exec(s);
  if (plain) {
    const n = Number(s.replace(",", "."));
    const decimal = /[.,]/.test(s);
    const unit: PlaytimeUnit = headerUnit ?? (decimal ? "hours" : "seconds");
    const minutes = unit === "seconds" ? n / 60 : unit === "minutes" ? n : n * 60;
    return { minutes: Math.round(minutes), guessed: headerUnit ? null : unit };
  }
  const clock = /^(?:(\d+)\.)?(\d+):(\d{2}):(\d{2})(?:\.\d+)?$/.exec(s); // .NET TimeSpan: [d.]hh:mm:ss
  if (clock) return { minutes: Math.round(((Number(clock[1] ?? 0) * 24 + Number(clock[2])) * 3600 + Number(clock[3]) * 60 + Number(clock[4])) / 60), guessed: null };
  if (/\d\s*(?:s|sec|secs|seconds?)\b/i.test(s) || /\d\s*d(?:ays?)?\b/i.test(s)) {
    let total = 0;
    for (const m of s.matchAll(/(\d+(?:[.,]\d+)?)\s*(days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b/gi)) {
      const n = Number(m[1]!.replace(",", "."));
      const u = m[2]!.toLowerCase();
      total += u.startsWith("d") ? n * 1440 : u.startsWith("h") ? n * 60 : u.startsWith("m") ? n : n / 60;
    }
    return { minutes: Math.round(total), guessed: null };
  }
  const d = parseDuration(s);
  return d.ok ? { minutes: d.minutes, guessed: null } : null;
}

const headerUnitOf = (h: string): PlaytimeUnit | null => {
  const n = h.toLowerCase();
  return n.includes("second") ? "seconds" : n.includes("minute") ? "minutes" : n.includes("hour") ? "hours" : null;
};

export function parseYear(raw: string): number | null {
  const m = /\b(19[5-9]\d|20\d\d)\b/.exec(raw);
  return m ? Number(m[1]) : null;
}

/** YYYY-MM-DD from ISO dates and day/month/year (day first unless the month is obviously the first number). */
export function parseDay(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  const pad = (n: number | string) => String(n).padStart(2, "0");
  const ok = (y: number, m: number, d: number) => (y >= 1970 && m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${pad(m)}-${pad(d)}` : null);
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
  if (m) return ok(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(s);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    return a <= 12 && b > 12 ? ok(Number(m[3]), a, b) : ok(Number(m[3]), b, a);
  }
  return null;
}

const TRUE_RE = /^(true|yes|y|1|x|✓)$/i;
export const parseBool = (raw: string) => TRUE_RE.test(raw.trim());

/** Playnite completion statuses that mean "finished". */
export const isFinished = (status: string | null) => !!status && /^(beaten|completed|complete|finished|100%?)$/i.test(status.trim());
export const isPlayingNow = (status: string | null) => !!status && /^playing$/i.test(status.trim());

// ---------------------------------------------------------------------------------------------------------------
// Rows

export interface PlayniteRow {
  title: string;
  /** Library names as listed (first is the main one). */
  sources: string[];
  gameId: string | null;
  playtimeMin: number;
  status: string | null;
  releaseYear: number | null;
  platforms: string[];
  added: string | null;
  lastActivity: string | null;
  favorite: boolean;
  hidden: boolean;
  installed: boolean;
}

export interface PlayniteFile {
  format: "csv" | "json";
  delimiter: string | null;
  /** Field → the header it was read from. */
  mapped: Partial<Record<PlayniteField, string>>;
  /** Headers that matched nothing (ignored). */
  ignored: string[];
  rows: PlayniteRow[];
  /** Rows without a game name. */
  blank: number;
  /** What was assumed while reading (play time unit and so on), in plain words. */
  notes: string[];
}

const splitList = (s: string) =>
  s
    .split(/[,;|]/)
    .map((x) => x.trim())
    .filter(Boolean);

export function parsePlaynite(input: string): PlayniteFile {
  const raw = readRows(input);
  const mapped: Partial<Record<PlayniteField, string>> = {};
  const ignored: string[] = [];
  const claim = (h: string, field: PlayniteField) => {
    // "ID" is only the game id when there is no GameId column; the first matching header wins.
    const have = mapped[field];
    if (!have) mapped[field] = h;
    else if (field === "gameId" && norm(have) === "id" && norm(h) !== "id") mapped[field] = h;
    else ignored.push(h);
  };
  for (const h of raw.headers) {
    const field = ALIAS_LOOKUP.get(norm(h));
    if (field) claim(h, field);
    else if (h) ignored.push(h);
  }
  if (!mapped.name) {
    throw new PlayniteParseError(`No game name column found. The file needs a column called ${HEADER_ALIASES.name.slice(0, 3).join(", ")} or similar. Columns seen: ${raw.headers.filter(Boolean).slice(0, 12).join(", ") || "none"}.`);
  }
  const notes: string[] = [];
  const pt = mapped.playtime;
  const headerUnit = pt ? headerUnitOf(pt) : null;
  const guessedUnits = new Set<PlaytimeUnit>();
  let unreadable = 0;
  let blank = 0;
  const rows: PlayniteRow[] = [];
  const cell = (r: Record<string, string>, f: PlayniteField) => (mapped[f] ? (r[mapped[f]!] ?? "").trim() : "");
  for (const r of raw.rows) {
    const title = cell(r, "name").replace(/\s+/g, " ");
    if (!title) {
      blank++;
      continue;
    }
    let playtimeMin = 0;
    const ptRaw = cell(r, "playtime");
    if (ptRaw !== "") {
      const p = parsePlaytime(ptRaw, headerUnit);
      if (p) {
        playtimeMin = p.minutes;
        if (p.guessed) guessedUnits.add(p.guessed);
      } else unreadable++;
    }
    const rel = cell(r, "releaseDate");
    const idRaw = cell(r, "gameId");
    rows.push({
      title,
      sources: splitList(cell(r, "source")),
      gameId: /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(idRaw) ? null : idRaw || null, // Playnite's own GUID isn't the library's id
      playtimeMin,
      status: cell(r, "completion") || null,
      releaseYear: rel ? parseYear(rel) : null,
      platforms: splitList(cell(r, "platforms")),
      added: parseDay(cell(r, "added")),
      lastActivity: parseDay(cell(r, "lastActivity")),
      favorite: parseBool(cell(r, "favorite")),
      hidden: parseBool(cell(r, "hidden")),
      installed: parseBool(cell(r, "installed")),
    });
  }
  if (pt) {
    if (headerUnit) notes.push(`Play time is read as ${headerUnit}, from the "${pt}" column.`);
    else if (guessedUnits.has("seconds")) notes.push(`Play time has no unit in the "${pt}" column, so plain numbers are read as seconds, which is what Playnite stores.${guessedUnits.has("hours") ? " Numbers with a decimal point are read as hours." : ""}`);
    else if (guessedUnits.has("hours")) notes.push(`Play time numbers with a decimal point in "${pt}" are read as hours.`);
    if (unreadable > 0) notes.push(`${unreadable} play time ${unreadable === 1 ? "value" : "values"} couldn't be read and count as zero.`);
  } else notes.push("There is no play time column, so every game counts as unplayed.");
  if (blank > 0) notes.push(`${blank} ${blank === 1 ? "row has" : "rows have"} no game name and ${blank === 1 ? "was" : "were"} skipped.`);
  return { format: raw.format, delimiter: raw.delimiter, mapped, ignored, rows, blank, notes };
}

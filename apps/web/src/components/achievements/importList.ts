/** Pure parsing and planning for "Import list": turns pasted text or a file into achievement rows, and says what each row would do. */

export interface ImportRow {
  name: string;
  description?: string | null;
  hidden?: boolean;
  unlocked?: boolean;
  unlockedOn?: string | null;
  rarityPct?: number | null;
}
export interface ParseResult {
  rows: ImportRow[];
  /** Plain-language problems, one per line, for the format error list. */
  errors: string[];
}
export const MAX_ROWS = 2000;
export const MAX_BYTES = 1024 * 1024;

const norm = (s: string) => s.trim().replace(/\s+/g, " ");
export const nameKey = (s: string) => norm(s).toLowerCase();

const TRUE = new Set(["true", "yes", "y", "1", "x", "unlocked", "achieved", "earned", "done", "complete", "completed", "✓", "✔"]);
const FALSE = new Set(["false", "no", "n", "0", "", "locked", "not achieved", "not earned", "incomplete"]);
const asBool = (v: string): boolean | null => (TRUE.has(v.trim().toLowerCase()) ? true : FALSE.has(v.trim().toLowerCase()) ? false : null);

function asDate(v: string): string | null {
  const t = v.trim();
  if (!t) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(Date.parse(t))) return t;
  const d = new Date(t);
  if (Number.isNaN(d.getTime()) || d.getFullYear() < 1990) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function asPct(v: string): number | null {
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*%?\s*$/.exec(v);
  if (!m) return null;
  const n = Number(m[1]!.replace(",", "."));
  return n >= 0 && n <= 100 ? n : null;
}

/** Split text into records of cells, honouring double quotes (a quoted cell may hold the delimiter, a newline or "" for a quote). */
export function splitDelimited(text: string, delim: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let started = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') (cell += '"', i++);
        else quoted = false;
      } else cell += c;
    } else if (c === '"' && cell === "") {
      quoted = true;
      started = true;
    } else if (c === delim) {
      row.push(cell);
      cell = "";
      started = true;
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      if (started || cell !== "") row.push(cell);
      if (row.length) out.push(row);
      row = [];
      cell = "";
      started = false;
    } else cell += c;
  }
  if (started || cell !== "") row.push(cell);
  if (row.length) out.push(row);
  return out.filter((r) => r.some((c) => c.trim() !== ""));
}

type Col = "name" | "description" | "hidden" | "unlocked" | "unlockedOn" | "rarity";
const HEADERS: Record<Col, string[]> = {
  name: ["name", "title", "achievement", "achievement name"],
  description: ["description", "desc", "details", "how to unlock", "requirement"],
  hidden: ["hidden", "secret"],
  unlocked: ["unlocked", "achieved", "status", "earned", "state"],
  unlockedOn: ["unlocked on", "unlocked at", "date", "achieved on", "date unlocked", "unlock date", "earned on", "unlocked date"],
  rarity: ["rarity", "%", "percent", "percentage", "rarity %", "rarity pct"],
};
const colOf = (h: string): Col | null => {
  const k = h.trim().toLowerCase().replace(/[_-]+/g, " ");
  for (const c of Object.keys(HEADERS) as Col[]) if (HEADERS[c].includes(k)) return c;
  return null;
};

function fromTable(cells: string[][], delim: string, errors: string[]): ImportRow[] {
  const header = cells[0]!.map(colOf);
  const hasHeader = header.includes("name");
  const idx = new Map<Col, number>();
  if (hasHeader) header.forEach((c, i) => c && !idx.has(c) && idx.set(c, i));
  else (idx.set("name", 0), idx.set("description", 1));
  if (hasHeader) {
    const unknown = cells[0]!.filter((h, i) => h.trim() && !header[i]);
    if (unknown.length) errors.push(`Ignored columns: ${unknown.map((u) => u.trim()).join(", ")}.`);
  } else if (cells.some((r) => r.length > 2)) errors.push(`No header row found, so only the first two columns (name and description) were used. Add a header with "name" to use more.`);
  const rows: ImportRow[] = [];
  const first = hasHeader ? 1 : 0;
  for (let n = first; n < cells.length; n++) {
    const r = cells[n]!;
    const at = (c: Col) => (idx.has(c) ? (r[idx.get(c)!] ?? "").trim() : "");
    const label = `Line ${n + 1}`;
    if (!at("name")) {
      errors.push(`${label}: no name, skipped.`);
      continue;
    }
    const row: ImportRow = { name: norm(at("name")) };
    if (at("description")) row.description = at("description");
    if (idx.has("hidden")) {
      const b = asBool(at("hidden"));
      if (b === null) errors.push(`${label}: couldn't read hidden "${at("hidden")}".`);
      else if (b) row.hidden = true;
    }
    if (idx.has("unlocked")) {
      const b = asBool(at("unlocked"));
      if (b === null) errors.push(`${label}: couldn't read unlocked "${at("unlocked")}".`);
      else if (b) row.unlocked = true;
    }
    if (at("unlockedOn")) {
      const d = asDate(at("unlockedOn"));
      if (!d) errors.push(`${label}: couldn't read the date "${at("unlockedOn")}".`);
      else (row.unlockedOn = d, (row.unlocked = true));
    }
    if (at("rarity")) {
      const p = asPct(at("rarity"));
      if (p === null) errors.push(`${label}: rarity "${at("rarity")}" should be a percentage from 0 to 100.`);
      else row.rarityPct = p;
    }
    rows.push(row);
  }
  void delim;
  return rows;
}

function fromJson(text: string, errors: string[]): ImportRow[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    errors.push("That isn't valid JSON.");
    return [];
  }
  const list = Array.isArray(data) ? data : data && typeof data === "object" && Array.isArray((data as { achievements?: unknown }).achievements) ? (data as { achievements: unknown[] }).achievements : null;
  if (!list) {
    errors.push("JSON should be a list of objects like {\"name\": \"...\", \"description\": \"...\"}.");
    return [];
  }
  const rows: ImportRow[] = [];
  list.forEach((o, i) => {
    if (!o || typeof o !== "object") return void errors.push(`Item ${i + 1}: not an object, skipped.`);
    const rec = new Map<Col, unknown>();
    for (const [k, v] of Object.entries(o)) {
      const c = colOf(k);
      if (c && !rec.has(c)) rec.set(c, v);
    }
    const str = (c: Col) => (rec.get(c) == null ? "" : String(rec.get(c)));
    const name = norm(str("name"));
    if (!name) return void errors.push(`Item ${i + 1}: no name, skipped.`);
    const row: ImportRow = { name };
    if (str("description").trim()) row.description = str("description").trim();
    if (rec.has("hidden") && asBool(str("hidden")) === true) row.hidden = true;
    if (rec.has("unlocked") && asBool(str("unlocked")) === true) row.unlocked = true;
    if (str("unlockedOn")) {
      const d = asDate(str("unlockedOn"));
      if (d) (row.unlockedOn = d, (row.unlocked = true));
      else errors.push(`Item ${i + 1}: couldn't read the date "${str("unlockedOn")}".`);
    }
    if (str("rarity")) {
      const p = asPct(str("rarity"));
      if (p === null) errors.push(`Item ${i + 1}: rarity "${str("rarity")}" should be from 0 to 100.`);
      else row.rarityPct = p;
    }
    rows.push(row);
  });
  return rows;
}

/** Name line, optional description line(s), blank line between entries. A list with no blank lines is one name per line. */
function fromText(text: string): ImportRow[] {
  const lines = text.split(/\r\n|\r|\n/).map((l) => l.trim());
  const blocks: string[][] = [[]];
  for (const l of lines) l === "" ? (blocks[blocks.length - 1]!.length && blocks.push([])) : blocks[blocks.length - 1]!.push(l);
  const real = blocks.filter((b) => b.length);
  return real.length === 1 && real[0]!.length > 1 ? real[0]!.map((name) => ({ name: norm(name) })) : real.map((b) => ({ name: norm(b[0]!), ...(b.length > 1 ? { description: b.slice(1).join(" ") } : {}) }));
}

const countDelim = (line: string, d: string) => splitDelimited(line, d)[0]?.length ?? 0;

/** Work out the format (JSON, TSV, CSV or plain text) and read it. Never throws. */
export function parseList(input: string): ParseResult {
  const text = input.replace(/^﻿/, "");
  const errors: string[] = [];
  if (!text.trim()) return { rows: [], errors: [] };
  let rows: ImportRow[];
  const t = text.trim();
  if (t.startsWith("[") || t.startsWith("{")) rows = fromJson(t, errors);
  else {
    const lines = text.split(/\r\n|\r|\n/).filter((l) => l.trim());
    const first = lines[0]!;
    const delim = first.includes("\t") ? "\t" : first.includes(",") ? "," : null;
    const header = delim ? splitDelimited(first, delim)[0]!.map(colOf) : [];
    const table = delim && (header.includes("name") || lines.every((l) => countDelim(l, delim) === 2) || (delim === "\t" && lines.every((l) => l.includes("\t"))));
    rows = table ? fromTable(splitDelimited(text, delim!), delim!, errors) : fromText(text);
  }
  if (rows.length > MAX_ROWS) {
    errors.push(`Only the first ${MAX_ROWS} achievements are used (the list had ${rows.length}).`);
    rows = rows.slice(0, MAX_ROWS);
  }
  return { rows, errors };
}

// --- plan ---------------------------------------------------------------------------------------------------

export type RowState = "new" | "update" | "there";
export const STATE_LABEL: Record<RowState, string> = { new: "New", update: "Will update", there: "Already there" };
export interface PlanRow {
  row: ImportRow;
  state: RowState;
}

/** What each row would do. Repeats of a name inside the list count once (the first). Updates only ever fill an empty description. */
export function planRows(rows: readonly ImportRow[], existing: readonly { name: string; description?: string | null }[]): PlanRow[] {
  const have = new Map<string, { description?: string | null }>();
  for (const e of existing) if (!have.has(nameKey(e.name))) have.set(nameKey(e.name), e);
  const seen = new Set<string>();
  const out: PlanRow[] = [];
  for (const row of rows) {
    const k = nameKey(row.name);
    if (seen.has(k)) continue;
    seen.add(k);
    const e = have.get(k);
    out.push({ row, state: !e ? "new" : row.description?.trim() && !e.description?.trim() ? "update" : "there" });
  }
  return out;
}

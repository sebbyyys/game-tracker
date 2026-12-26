/**
 * The words for an edit: which fields changed, what the screens call them and how their values read. They make the
 * activity summary ("Changed the priority of Hades from High to Low") and what Undo says came back. Free text (notes,
 * reviews, links) is never put in a message. Columns only the server keeps are not listed here, so they don't count.
 */
import { formatDuration, formatPaid } from "@gt/core";

export type EditedTable = "games" | "completions" | "playthroughs";

interface Field {
  /** What the screens call it. */
  word: string;
  /** "The notes are", not "is". */
  plural?: boolean;
  /** How a value reads. Without it the value is never put in a message. */
  show?: (value: unknown) => string;
  /** What an empty value is called, where empty is itself a choice. */
  none?: string;
  /** A yes/no field: what was done and what is so afterwards, each for yes and for no. `{t}` is the game. */
  yesNo?: { did: [yes: string, no: string]; is: [yes: string, no: string] };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const clip = (text: string, max = 40) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

const text = (v: unknown) => clip(String(v));
const minutes = (v: unknown) => formatDuration(v as number);
/** "3 Jan 2026", always with the year: the log is read long after. */
export const day = (v: unknown) => {
  const [y, m, d] = String(v).split("-").map(Number);
  return `${d} ${MONTHS[m! - 1]} ${y}`;
};

const marked = (as: string): Field["yesNo"] => ({
  did: [`Marked {t} as ${as}`, `Marked {t} as not ${as}`],
  is: [`{t} is marked as ${as}`, `{t} is marked as not ${as}`],
});
const lengths: Record<string, Field> = {
  hltbMainMin: { word: "HLTB main story", show: minutes },
  hltbExtraMin: { word: "HLTB main + extra", show: minutes },
  hltb100Min: { word: "HLTB 100%", show: minutes },
};
const names: Field = { word: '"Played with" names', plural: true };
const story: Record<string, Field> = {
  storyOn: { word: "story finish date", show: day },
  storyMin: { word: "story hours", plural: true, show: minutes },
};

const FIELDS: Record<EditedTable, Record<string, Field>> = {
  games: {
    title: { word: "title", show: text },
    releaseYear: { word: "release year", show: text },
    priority: { word: "priority", show: text },
    platform: { word: "platform", show: text },
    type: { word: "type", show: text },
    genre: { word: "genre", show: text },
    addedOn: { word: '"Got it on" date', show: day },
    owned: { word: "ownership", yesNo: marked("owned") },
    playedBefore: { word: "played before", yesNo: marked("played before") },
    ongoing: { word: "ongoing", yesNo: { did: ["Marked {t} as ongoing", "Marked {t} as not ongoing"], is: ["{t} is ongoing", "{t} is not ongoing"] } },
    ...lengths,
    backloggdUrl: { word: "Backloggd link" },
    hltbUrl: { word: "HowLongToBeat link" },
    tags: { word: "tags", plural: true },
    notes: { word: "notes", plural: true },
    trackAchievements: { word: "achievement tracking", show: (v) => (v ? "Always" : "Never"), none: "Automatic" },
    priceTargetMinor: { word: "price target" },
    coverFocus: { word: "picture focus" },
    bannerFocus: { word: "picture focus" },
    paid: { word: "price paid", show: text },
  },
  completions: {
    startedOn: { word: "start date", show: day },
    completedOn: { word: "finish date", show: day },
    playedMin: { word: "time played", show: minutes },
    score: { word: "score", show: (v) => `${v}/10` },
    hundredPercent: { word: "mastered", yesNo: { did: ["Marked {t} as mastered", "Marked {t} as not mastered"], is: ["{t} is mastered", "{t} is not mastered"] } },
    recommend: { word: "recommendation", show: text },
    notes: { word: "review notes", plural: true },
    hltbMainMin: lengths.hltbMainMin!,
    ...story,
    playedWith: names,
  },
  playthroughs: {
    name: { word: "run name", show: text },
    target: { word: "target", show: text },
    startedOn: { word: "start date", show: day },
    endedOn: { word: "end date", show: day },
    lastPlayedOn: { word: "last played date", show: day },
    result: { word: "result", show: (v) => (v === "dropped" ? "Dropped" : "Shelved") },
    playedMin: { word: "time played", show: minutes },
    clockStartMin: { word: "clock start", show: minutes },
    ...lengths,
    onHold: { word: "on hold", yesNo: { did: ["Put {t} on hold", "Took {t} off hold"], is: ["{t} is on hold", "{t} is off hold"] } },
    currentArea: { word: "area" },
    notes: { word: "playthrough notes", plural: true },
    review: { word: "review" },
    ...story,
    playedWith: names,
  },
};

type Values = Record<string, unknown>;

/** The price is kept in two columns and read as one ("£34.99"), so both sides of a change are put together first. */
function asPrice(row: object, changes: object): [row: object, changes: object] {
  if (!("paidMinor" in changes) && !("paidCurrency" in changes)) return [row, changes];
  const read = (r: Values) => formatPaid(r.paidMinor as number | null, r.paidCurrency as string | null);
  const { paidMinor: _minor, paidCurrency: _currency, ...rest } = changes as Values;
  return [{ ...row, paid: read(row as Values) }, { ...rest, paid: read({ ...row, ...changes }) }];
}

/** A wishlist game's date is the day it was wanted, and the screens call it that. */
const fieldOf = (table: EditedTable, key: string, row: object): Field => {
  const { status, owned } = row as Values;
  return table === "games" && key === "addedOn" && status === "backlog" && owned === false ? { ...FIELDS.games.addedOn!, word: '"Wishlisted on" date' } : FIELDS[table][key]!;
};

const filled = (v: unknown) => !(v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0));
/** The changed columns that the screens know about. */
const known = (table: EditedTable, values: object) => Object.keys(FIELDS[table]).filter((k) => k in values);
const fill = (sentence: string, t: string) => sentence.replace("{t}", () => t);
const and = (words: string[]) => (words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

/** A change that makes a game owned: a wishlist game, or one started or finished before you owned it. */
const gotIt = (changes: object) => (changes as Values).owned === true;

/**
 * Its date moves to the day you got it, so the day it was wanted stays readable in the log:
 * "on the wishlist since 3 Jan 2026". Empty for any other change, or when it had no date or keeps it.
 */
export function wishlistedSince(before: object, changes: object): string {
  const on = (before as Values).addedOn;
  return gotIt(changes) && on && "addedOn" in changes ? `on the wishlist since ${day(on)}` : "";
}
export const inBrackets = (text: string) => (text ? ` (${text})` : "");

/**
 * The summary of an edit. `before` is the row as it was and `changes` the columns written; `asBefore` is the plain
 * "Edited …" line, used when more than three fields changed, or none that has a name.
 */
export function editSummary(table: EditedTable, title: string, before: object, changes: object, asBefore: string): string {
  if (table !== "games" || !gotIt(changes)) return describeEdit(table, title, before, changes, asBefore);
  // Getting a game is one thing: the date that moves with it isn't named as a second one.
  const { addedOn: _moved, ...rest } = changes as Values;
  return describeEdit(table, title, before, rest, asBefore) + inBrackets(wishlistedSince(before, changes));
}

function describeEdit(table: EditedTable, title: string, row: object, written: object, asBefore: string): string {
  const [before, changes] = asPrice(row, written);
  const keys = known(table, changes);
  const after = { ...before, ...changes };
  const words = [...new Set(keys.map((k) => fieldOf(table, k, after).word))];
  if (words.length === 0 || words.length > 3) return asBefore;
  if (keys.length > 1) return `Changed the ${and(words)} of ${title}`;

  const key = keys[0]!;
  const f = fieldOf(table, key, after);
  const from = (before as Values)[key];
  const to = (changes as Values)[key];
  if (f.yesNo) return fill(f.yesNo.did[to ? 0 : 1], title);
  if (key === "title") return `Renamed ${String(from)} to ${String(to)}`;
  const had = f.none !== undefined || filled(from);
  const has = f.none !== undefined || filled(to);
  if (!f.show) return `${has ? "Changed" : "Cleared"} the ${f.word} of ${title}`;
  const read = (v: unknown) => (filled(v) ? f.show!(v) : f.none!);
  if (!had) return `Set the ${f.word} of ${title} to ${read(to)}`;
  if (!has) return `Cleared the ${f.word} of ${title} (it was ${read(from)})`;
  return `Changed the ${f.word} of ${title} from ${read(from)} to ${read(to)}`;
}

/** The summary of the same edit made to several games. `whom` is "12 games", or the title when it was only one. */
export function bulkEditSummary(values: object, added: string[], removed: string[], whom: string): string {
  const keys = known("games", values);
  const tagging = added.length > 0 || removed.length > 0;
  const words = [...keys.map((k) => FIELDS.games[k]!.word), ...(tagging ? ["tags"] : [])];
  if (words.length > 3) return `Edited ${whom}`;
  if (keys.length === 1 && !tagging) {
    const f = FIELDS.games[keys[0]!]!;
    const to = (values as Values)[keys[0]!];
    if (f.yesNo) return fill(f.yesNo.did[to ? 0 : 1], whom);
    if (!filled(to)) return `Cleared the ${f.word} of ${whom}`;
    return `Set the ${f.word} of ${whom} to ${f.show!(to)}`;
  }
  if (keys.length === 0 && (added.length === 0 || removed.length === 0)) {
    const tags = added.length ? added : removed;
    const what = tags.length > 3 ? `${tags.length} tags` : `the ${tags.length === 1 ? "tag" : "tags"} ${clip(and(tags))}`;
    return added.length ? `Added ${what} to ${whom}` : `Removed ${what} from ${whom}`;
  }
  return `Changed the ${and(words)} of ${whom}`;
}

/** What Undo says when exactly one field came back (`restored` holds the values put back to `row`); null otherwise. */
export function restoredText(table: EditedTable, title: string, row: object, values: object): string | null {
  // The price that came back is read from the row as it is now.
  const price = "paidMinor" in values || "paidCurrency" in values;
  const { paidMinor: _minor, paidCurrency: _currency, ...rest } = values as Values;
  const restored: object = price ? { ...rest, paid: formatPaid((row as Values).paidMinor as number | null, (row as Values).paidCurrency as string | null) } : values;
  // "Not owned" coming back is one thing: the old date coming with it isn't a second one.
  const notOwned = (restored as Values).owned === false;
  const keys = known(table, restored).filter((k) => !(notOwned && k === "addedOn"));
  if (keys.length !== 1) return null;
  const key = keys[0]!;
  const f = fieldOf(table, key, { ...row, ...restored });
  const v = (restored as Values)[key];
  const t = clip(title);
  if (f.yesNo) return `Undone. ${fill(f.yesNo.is[v ? 0 : 1], t)} again.`;
  if (!filled(v) && f.none === undefined) return `Undone. ${t} has no ${f.word} again.`;
  if (!f.show) return `Undone. The ${f.word} of ${t} ${f.plural ? "are" : "is"} back as before.`;
  if (key === "title") return `Undone. The title is ${f.show(v)} again.`;
  return `Undone. The ${f.word} of ${t} is ${filled(v) ? f.show(v) : f.none} again.`;
}

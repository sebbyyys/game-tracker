/**
 * Reads what Steam's console command `licences_print` prints: your licences, with the app ids in each. Two shapes: text
 * copied from the console window, and logs/console_log.txt, where every line has a time stamp and a licence is split over
 * many lines, one piece each. Pure: no network, no storage, one pass, and every pattern runs on one line.
 */
import { readLicenceDate } from "./steam-licences.ts";

export const MAX_LICENCE_LIST_APPS = 20_000;
const MAX_APP_ID = 2_147_483_647;

export interface LicenceApp {
  appId: number;
  /** yyyy-mm-dd, the day as Steam printed it. */
  date: string;
  /** False when every licence with this app is inactive. */
  active: boolean;
}

export interface ParsedLicenceList {
  apps: LicenceApp[];
  /** Different licences read. */
  licences: number;
  /** The text starts partway through a licence: the console window has dropped the first lines. */
  cutOff: boolean;
}

const STAMP = /^\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\]/;
const HEADER = /^License packageID (\d+):/;
const FIELD = /^- (State|Purchased|Apps|Depots)\s*:/;
// "Thu Oct  2 09:31:10 2025": the weekday and the time are not needed.
const PURCHASED = /- Purchased\s*:\s*[A-Za-z]{3} ([A-Za-z]{3})\s+(\d{1,2}) \d{2}:\d{2}:\d{2} (\d{4})\b/;
const LIST_END = /\(\d+ in total\)$/;

/** Cheap test for Steam's console list, as against the licences page. */
export const isLicenceList = (text: string): boolean => /License packageID \d+:/.test(text);

/** One entry per app: its earliest active licence, or with none its earliest inactive one. */
export function oneLicencePerApp(list: Iterable<LicenceApp>): LicenceApp[] {
  const out = new Map<number, LicenceApp>();
  for (const a of list) {
    const have = out.get(a.appId);
    if (!have || (a.active === have.active ? a.date < have.date : a.active)) out.set(a.appId, a);
  }
  return [...out.values()];
}

interface Licence {
  id: number;
  /** The rest of its "Purchased" line: day, time and how it was paid for. */
  bought: string;
  date: string | null;
  active: boolean;
  apps: number[];
}

/** A line of an app list holds ids, commas, "..." and the closing "(n in total)". Returns whether the list goes on. */
function readApps(into: number[], line: string): boolean {
  const end = LIST_END.exec(line);
  const parts = (end ? line.slice(0, end.index) : line).split(",").map((p) => p.trim());
  // Anything else is another line of the log, printed in between.
  if (parts.every((p) => p === "" || p === "..." || /^\d+$/.test(p))) {
    for (const p of parts) {
      const id = Number(p);
      if (id > 0 && id <= MAX_APP_ID) into.push(id);
    }
  }
  return !end;
}

export function parseLicenceList(text: string): ParsedLicenceList {
  const licences = new Map<string, Licence>();
  let at: Licence | null = null;
  /** The field whose value is on the lines that follow (the log splits them off). */
  let reading: "state" | "apps" | null = null;
  let cutOff = false;
  // Printed again later, a licence replaces what was read before. The package alone doesn't tell licences apart: one that
  // came with a subscription (EA Play) and ended stays listed beside the copy bought afterwards, in any order.
  // Package 0 is Steam's own, dated to the account's start.
  const keep = () => {
    if (at && at.id !== 0 && at.date) licences.set(`${at.id} ${at.bought}`, at);
  };

  for (const raw of text.split(/\r\n|\r|\n/)) {
    const stamp = STAMP.exec(raw);
    const line = (stamp ? raw.slice(stamp[0].length) : raw).trim();
    const header = HEADER.exec(line);
    if (header) {
      keep();
      at = { id: Number(header[1]), bought: "", date: null, active: true, apps: [] };
      reading = null;
      continue;
    }
    const field = FIELD.exec(line);
    if (!at) {
      if (field && !stamp && field[1] !== "Purchased") cutOff = true;
      continue;
    }
    if (field) {
      const rest = line.slice(field[0].length).trim();
      if (field[1] === "State") {
        if (rest) at.active = rest.startsWith("Active");
        reading = rest ? null : "state";
      } else if (field[1] === "Apps") {
        reading = readApps(at.apps, rest) ? "apps" : null;
      } else {
        reading = null;
      }
    } else if (reading === "state" && line) {
      at.active = line.startsWith("Active");
      reading = null;
    } else if (reading === "apps") {
      reading = readApps(at.apps, line) ? "apps" : null;
    }
    // On the State line in the console window, on a line of its own in the log.
    const bought = PURCHASED.exec(line);
    if (bought) {
      const read = readLicenceDate(`${bought[2]} ${bought[1]}, ${bought[3]}`);
      if (read && "iso" in read) {
        at.date = read.iso;
        at.bought = line.slice(line.indexOf("- Purchased")).replace(/\s+/g, " ");
      }
    }
  }
  keep();

  const all: LicenceApp[] = [];
  for (const l of licences.values()) for (const appId of l.apps) all.push({ appId, date: l.date!, active: l.active });
  return { apps: oneLicencePerApp(all), licences: licences.size, cutOff };
}

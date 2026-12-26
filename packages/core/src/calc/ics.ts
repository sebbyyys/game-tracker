/**
 * Release dates as an iCalendar file (RFC 5545), for the calendar feed and the one-off download. Pure: the same events give
 * the same bytes, so a calendar app only sees a change when something in the file changed.
 */
import { addDays } from "../dates.ts";

export interface ReleaseEvent {
  gameId: number;
  title: string;
  /** yyyy-mm-dd: only games with an exact date are listed. */
  releaseDate: string;
  owned: boolean;
  status: string;
  updatedAt: Date;
}

/** Where a tracked game that isn't completed sits, in the same words wherever it is shown. */
export const releaseWhere = (r: { owned: boolean; status: string }) => (r.status === "playing" ? "Now playing" : r.owned ? "In your backlog" : "On your wishlist");

/** A TEXT value: backslash, semicolon, comma and line breaks are escaped, other control characters are dropped. */
const text = (s: string) =>
  s
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, " ")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, "")
    .replace(/[\\;,]/g, "\\$&")
    .replace(/\n/g, "\\n");

/** A content line is at most 75 octets of UTF-8, and goes on in lines that start with a space. A character is never split. */
function fold(line: string): string {
  let out = "";
  let size = 0;
  for (const ch of line) {
    const code = ch.codePointAt(0)!;
    const octets = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    if (size + octets > 75) {
      out += "\r\n ";
      size = 1;
    }
    out += ch;
    size += octets;
  }
  return out;
}

const day = (iso: string) => iso.replaceAll("-", "");
/** 2026-12-26T10:15:00.000Z → 20261226T101500Z */
const stamp = (d: Date) => d.toISOString().replace(/[-:]|\.\d{3}/g, "");

export function buildReleaseIcs(events: readonly ReleaseEvent[], { name }: { name: string }): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Game Tracker//Release dates//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${text(name)}`,
    "REFRESH-INTERVAL;VALUE=DURATION:PT12H",
    "X-PUBLISHED-TTL:PT12H",
  ];
  for (const e of events) {
    const changed = stamp(e.updatedAt);
    lines.push(
      "BEGIN:VEVENT",
      `UID:game-${e.gameId}-release@game-tracker`,
      `DTSTAMP:${changed}`,
      `LAST-MODIFIED:${changed}`,
      `DTSTART;VALUE=DATE:${day(e.releaseDate)}`,
      `DTEND;VALUE=DATE:${day(addDays(e.releaseDate, 1))}`,
      `SUMMARY:${text(`${e.title} is out`)}`,
      `DESCRIPTION:${text(releaseWhere(e))}`,
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(fold).join("\r\n")}\r\n`;
}

import { describe, expect, it } from "vitest";
import { buildReleaseIcs, releaseWhere, type ReleaseEvent } from "../src/index.ts";

const event = (patch: Partial<ReleaseEvent> = {}): ReleaseEvent => ({
  gameId: 7,
  title: "Zz Lantern Keep",
  releaseDate: "2026-12-20",
  owned: true,
  status: "backlog",
  updatedAt: new Date("2026-12-01T09:08:07.654Z"),
  ...patch,
});
const ics = (events: ReleaseEvent[]) => buildReleaseIcs(events, { name: "Game releases" });
/** The logical lines, with folded ones put back together. */
const unfold = (s: string) => s.replaceAll("\r\n ", "").split("\r\n");
const line = (s: string, key: string) => unfold(s).find((l) => l.startsWith(key));
const octets = (s: string) => new TextEncoder().encode(s).length;

describe("buildReleaseIcs", () => {
  it("writes the calendar and an all-day event, with CRLF line ends", () => {
    const out = ics([event()]);
    expect(out).toBe(
      [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Game Tracker//Release dates//EN",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        "X-WR-CALNAME:Game releases",
        "REFRESH-INTERVAL;VALUE=DURATION:PT12H",
        "X-PUBLISHED-TTL:PT12H",
        "BEGIN:VEVENT",
        "UID:game-7-release@game-tracker",
        "DTSTAMP:20261201T090807Z",
        "LAST-MODIFIED:20261201T090807Z",
        "DTSTART;VALUE=DATE:20261220",
        "DTEND;VALUE=DATE:20261221",
        "SUMMARY:Zz Lantern Keep is out",
        "DESCRIPTION:In your backlog",
        "TRANSP:TRANSPARENT",
        "END:VEVENT",
        "END:VCALENDAR",
        "",
      ].join("\r\n"),
    );
    expect(out.replaceAll("\r\n", "")).not.toMatch(/[\r\n]/);
    expect(ics([event()])).toBe(out);
  });

  it("is still a calendar with nothing in it", () => {
    const out = ics([]);
    expect(out.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(out.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(out).not.toContain("VEVENT");
  });

  it("escapes commas, semicolons, backslashes and line breaks, and drops other control characters", () => {
    const out = ics([event({ title: "A, B; C\\D\r\nE\nF\rG\u0000\u0007H\tI\u007f\u0085J" })]);
    expect(line(out, "SUMMARY:")).toBe("SUMMARY:A\\, B\\; C\\\\D\\nE\\nF\\nGH IJ is out");
  });

  it("can't be made to start a line of its own by a title", () => {
    const out = ics([event({ title: "Zz\r\nEND:VEVENT\r\nBEGIN:VEVENT" })]);
    expect(unfold(out).filter((l) => l === "BEGIN:VEVENT")).toHaveLength(1);
    expect(unfold(out).filter((l) => l === "END:VEVENT")).toHaveLength(1);
  });

  it("folds at 75 octets without splitting a character", () => {
    const title = "Zz 🎮🚀 星の灯台と長い長い冒険の物語 ".repeat(6);
    const out = ics([event({ title })]);
    for (const l of out.split("\r\n")) expect(octets(l), l).toBeLessThanOrEqual(75);
    // No line starts or ends inside a surrogate pair.
    expect(out).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/);
    expect(out.split("\r\n").length).toBeGreaterThan(ics([event()]).split("\r\n").length);
    expect(line(out, "SUMMARY:")).toBe(`SUMMARY:${title} is out`);
  });

  it("folds a line that is exactly 75 octets only when it is longer", () => {
    const fits = "x".repeat(75 - "SUMMARY: is out".length);
    expect(ics([event({ title: fits })])).toContain(`SUMMARY:${fits} is out\r\nDESCRIPTION`);
    expect(ics([event({ title: `${fits}y` })])).toContain(`SUMMARY:${fits}y is ou\r\n t\r\nDESCRIPTION`);
  });

  it("ends an event the next day, over months, years and leap days", () => {
    for (const [date, next] of [
      ["2027-01-31", "20270201"],
      ["2026-12-31", "20270101"],
      ["2027-02-28", "20270301"],
      ["2028-02-28", "20280229"],
      ["2028-02-29", "20280301"],
    ] as const) {
      expect(line(ics([event({ releaseDate: date })]), "DTEND")).toBe(`DTEND;VALUE=DATE:${next}`);
    }
  });

  it("says where the game is, in the words the app uses", () => {
    const desc = (owned: boolean, status: string) => line(ics([event({ owned, status })]), "DESCRIPTION:");
    expect(desc(false, "backlog")).toBe("DESCRIPTION:On your wishlist");
    expect(desc(true, "backlog")).toBe("DESCRIPTION:In your backlog");
    expect(desc(true, "playing")).toBe("DESCRIPTION:Now playing");
    expect(releaseWhere({ owned: false, status: "playing" })).toBe("Now playing");
  });
});

import { describe, expect, it } from "vitest";
import { isLicenceList, parseLicenceList } from "../src/import/steam-licence-list.ts";

// Every number and date here is made up.
interface Made {
  id: number;
  apps: number[];
  on?: string;
  state?: "Active" | "Inactive";
  billing?: string;
  /** More apps than are printed: the list ends in "...". */
  total?: number;
}

const DEPOTS = [9200001, 9200002, 9200003];

/** As copied from the console window. */
const copied = ({ id, apps, on = "Thu Oct  2 09:31:10 2025", state = "Active", billing = "CD Key", total }: Made) =>
  [
    `License packageID ${id}:`,
    ` - State   : ${state} (flags 0x200) - Purchased : ${on} in "GB", ${billing}`,
    ` - Apps\t: ${apps.map((a) => `${a}, `).join("")}${total ? "..." : ""} (${total ?? apps.length} in total)`,
    ` - Depots   : ${DEPOTS.join(", ")}, ... (53 in total)`,
  ].join("\n");

/** As in logs/console_log.txt: a time stamp on every line, one piece per line. */
const logged = ({ id, apps, on = "Thu Oct  2 09:31:10 2025", state = "Active", billing = "CD Key", total }: Made) =>
  [
    `License packageID ${id}:`,
    " - State   : ",
    state,
    " (flags 0x200)",
    ` - Purchased : ${on} in "", ${billing}`,
    " - Apps\t: ",
    ...apps.map((a) => `${a}, `),
    ...(total ? ["..."] : []),
    ` (${total ?? apps.length} in total)`,
    " - Depots   : ",
    ...DEPOTS.map((d) => `${d}, `),
    "...",
    " (53 in total)",
  ]
    .map((l) => `[2025-10-02 17:47:22] ${l}`)
    .join("\n");

const app = (appId: number, date: string, active = true) => ({ appId, date, active });
const sorted = (text: string) => parseLicenceList(text).apps.sort((a, b) => a.appId - b.appId);

const TWO: Made[] = [
  { id: 9000001, apps: [9100010, 9100011] },
  { id: 9000002, apps: [9100020], on: "Tue Dec  6 16:27:52 2016", billing: "Complimentary" },
];
const TWO_READ = [app(9100010, "2025-10-02"), app(9100011, "2025-10-02"), app(9100020, "2016-12-06")];

describe("Steam's console licence list", () => {
  it("is told apart from the licences page", () => {
    expect(isLicenceList(copied(TWO[0]!))).toBe(true);
    expect(isLicenceList(logged(TWO[0]!))).toBe(true);
    expect(isLicenceList("12 Dec, 2026\tClockwork Orchard\tSteam Store")).toBe(false);
    expect(isLicenceList("License packageID :")).toBe(false);
  });

  for (const [shape, make] of [["copied from the window", copied], ["from the log file", logged]] as const) {
    it(`reads text ${shape}, with either line ending, and not the depots`, () => {
      const text = TWO.map(make).join("\n");
      expect(sorted(text)).toEqual(TWO_READ);
      expect(parseLicenceList(text)).toMatchObject({ licences: 2, cutOff: false });
      expect(sorted(text.replace(/\n/g, "\r\n"))).toEqual(TWO_READ);
    });

    it(`keeps the copy you bought beside an ended subscription's licence with the same package, ${shape}`, () => {
      const ended: Made = { id: 9000005, apps: [9100050], on: "Mon Mar  2 10:00:00 2020", state: "Inactive", billing: "Master Subscription" };
      const own: Made = { id: 9000005, apps: [9100050], on: "Wed Jun  4 18:20:05 2025", billing: "Credit Card" };
      for (const list of [[ended, own], [own, ended], [own, ended, own, ended]]) {
        const read = parseLicenceList(list.map(make).join("\n"));
        expect(read).toEqual({ apps: [app(9100050, "2025-06-04")], licences: 2, cutOff: false });
      }
      // Refunded since the first time it was printed: the later print counts.
      expect(sorted([own, { ...own, state: "Inactive" as const }].map(make).join("\n"))).toEqual([app(9100050, "2025-06-04", false)]);
    });
  }

  it("takes the last printing of a licence", () => {
    const first = logged({ id: 9000001, apps: [9100010, 9100011] });
    const later = logged({ id: 9000001, apps: [9100010] });
    const r = parseLicenceList(`${first}\n${later}`);
    expect(r).toEqual({ apps: [app(9100010, "2025-10-02")], licences: 1, cutOff: false });
  });

  it("skips Steam's own package 0 and a licence whose date can't be read", () => {
    const text = [
      copied({ id: 0, apps: [9100010, 9100030], on: "Mon Jan  1 00:00:00 2007" }),
      copied({ id: 9000001, apps: [9100010] }),
      copied({ id: 9000002, apps: [9100040], on: "Mon Feb 30 10:00:00 2025" }),
      copied({ id: 9000003, apps: [9100050], on: "Unknown" }),
    ].join("\n");
    expect(parseLicenceList(text)).toEqual({ apps: [app(9100010, "2025-10-02")], licences: 1, cutOff: false });
  });

  it("dates an app by its earliest active licence, or its earliest inactive one if it has no other", () => {
    for (const make of [copied, logged]) {
      const text = [
        make({ id: 9000001, apps: [9100010], on: "Mon Mar  2 10:00:00 2020", state: "Inactive" }),
        make({ id: 9000002, apps: [9100010], on: "Tue May  4 10:00:00 2021" }),
        make({ id: 9000003, apps: [9100010], on: "Wed Jun  1 10:00:00 2022" }),
        make({ id: 9000004, apps: [9100020], on: "Thu Aug  5 10:00:00 2021", state: "Inactive", billing: "Guest Pass" }),
        make({ id: 9000005, apps: [9100020], on: "Fri Apr  3 10:00:00 2020", state: "Inactive" }),
      ].join("\n");
      expect(sorted(text)).toEqual([app(9100010, "2021-05-04"), app(9100020, "2020-04-03", false)]);
    }
  });

  it("reads what is printed of a long app list", () => {
    for (const make of [copied, logged]) {
      expect(sorted(make({ id: 9000001, apps: [9100010, 9100011], total: 53 }))).toEqual([app(9100010, "2025-10-02"), app(9100011, "2025-10-02")]);
    }
  });

  it("ignores the other lines of a log: before, between, after and in the middle of a list", () => {
    const other = (s: string) => `[2025-10-02 17:40:00] ${s}`;
    const block = logged(TWO[0]!).split("\n");
    const at = block.findIndex((l) => l.endsWith("9100010, "));
    block.splice(at + 1, 0, other("Loading 12 items, please wait"));
    const text = [other("] status"), other(" - Apps : 9100090, (1 in total)"), ...block, other("9100091, "), other("-- done 9100092"), logged(TWO[1]!), other("9100093, ")].join("\n");
    expect(sorted(text)).toEqual(TWO_READ);
    expect(parseLicenceList(text).cutOff).toBe(false);
  });

  it("notices a copy that starts partway through a licence", () => {
    const whole = copied(TWO[1]!);
    for (const from of [1, 2, 3]) {
      const tail = copied(TWO[0]!).split("\n").slice(from).join("\n");
      const r = parseLicenceList(`${tail}\n${whole}`);
      expect(r, `from line ${from}`).toEqual({ apps: [app(9100020, "2016-12-06")], licences: 1, cutOff: true });
    }
    expect(parseLicenceList(`] licences_print\n${whole}`).cutOff).toBe(false);
  });

  it("reads a log of 4 MB in under a second", () => {
    const parts: string[] = [];
    let size = 0;
    for (let i = 1; size < 4_000_000; i++) {
      const block = logged({ id: 9000000 + i, apps: [9100000 + i, 9300000 + i, 9400000 + i] });
      size += block.length + 1;
      parts.push(block);
    }
    const text = parts.join("\n");
    const from = performance.now();
    const r = parseLicenceList(text);
    expect(performance.now() - from).toBeLessThan(1000);
    expect(r.licences).toBe(parts.length);
    expect(r.apps).toHaveLength(parts.length * 3);
  });

  it("stays quick on long lines of near misses", () => {
    const from = performance.now();
    for (const line of [`License packageID ${"1".repeat(200_000)}`, `- Purchased ${" ".repeat(200_000)}x`, "- Purchased : ".repeat(20_000), `License packageID 9:\n - Apps : ${"1 ".repeat(100_000)}(`]) {
      parseLicenceList(line);
      isLicenceList(line);
    }
    expect(performance.now() - from).toBeLessThan(1000);
  });
});

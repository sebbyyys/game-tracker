import { describe, expect, it } from "vitest";
import { cleanLicenceName, isAddOnLicence, licenceDateCheck, MAX_LICENCE_ROWS, parseSteamLicences, readLicenceDate, stripLicenceEdition } from "../src/import/steam-licences.ts";

const row = (date: string, name: string, method = "Steam Store", extra = "Search") => `${date}\t${name}\t${extra}\t${method}`;
const PAGE = [
  "Store\tCommunity",
  "Licenses and product key activations",
  "Date\tItem\tSteamDB\tAcquisition Method",
  row("22 Dec, 2026", "Clockwork Orchard"),
  row("11 Dec, 2026", "Harbour Lights - Retail - [Digital] (RoW)", "Retail"),
  row("1 Dec, 2026", "RemovePocket Forge Demo", "Complimentary", "1234567"),
  row("30 Nov, 2026", "RemoveSkyline Free Weekend - Nov 2026", "Complimentary", "22"),
  row("29 Nov, 2026", "Remove Me", "Complimentary"),
  row("28 Nov, 2026", "RemoveArena 9", "Complimentary"),
  "Privacy Policy | Legal",
].join("\n");

describe("reading the licences page", () => {
  it("reads tab rows by header name, ignoring an added column and the page around them", () => {
    const r = parseSteamLicences(PAGE);
    expect(r.rows.map((x) => [x.date, x.name, x.method, x.skip])).toEqual([
      ["2026-12-22", "Clockwork Orchard", "Steam Store", null],
      ["2026-12-11", "Harbour Lights - Retail - [Digital] (RoW)", "Retail", null],
      ["2026-12-01", "Pocket Forge Demo", "Complimentary", "demo"],
      ["2026-11-30", "Skyline Free Weekend - Nov 2026", "Complimentary", "free-weekend"],
      // "Remove Me" is a title; the glued link is only stripped before a capital or a digit.
      ["2026-11-29", "Remove Me", "Complimentary", null],
      ["2026-11-28", "Arena 9", "Complimentary", null],
    ]);
    expect(r.ignoredLines).toBe(3);
  });

  it("keeps a paid title that starts with Remove", () => {
    expect(parseSteamLicences(row("2 Jan, 2025", "RemoveEverything")).rows[0]!.name).toBe("RemoveEverything");
  });

  it("reads rows without the header and without the extra column", () => {
    const r = parseSteamLicences("12 Dec, 2026\tClockwork Orchard\tSteam Store\r\nDec 3, 2025\tHarbour Lights\tRetail\n");
    expect(r.rows.map((x) => [x.date, x.name, x.method])).toEqual([
      ["2026-12-12", "Clockwork Orchard", "Steam Store"],
      ["2025-12-03", "Harbour Lights", "Retail"],
    ]);
  });

  it("reads one cell per line, with a Remove link and a footer", () => {
    const text = [
      "Date", "Item", "SteamDB", "Acquisition Method",
      "22 Dec, 2026", "Clockwork Orchard", "Search", "Steam Store",
      "1 Dec, 2026", "Remove", "Pocket Forge", "998877", "Complimentary",
      "3 Nov, 2026", "RemoveArena 9", "55", "Complimentary",
      "2 Nov, 2026", "Harbour Lights", "Retail",
      "Privacy Policy", "Steam Subscriber Agreement",
    ].join("\n");
    const r = parseSteamLicences(text);
    expect(r.rows.map((x) => [x.date, x.name, x.method])).toEqual([
      ["2026-12-22", "Clockwork Orchard", "Steam Store"],
      ["2026-12-01", "Pocket Forge", "Complimentary"],
      ["2026-11-03", "Arena 9", "Complimentary"],
      ["2026-11-02", "Harbour Lights", "Retail"],
    ]);
    expect(r.ignoredLines).toBe(2);
  });

  it("does not take the footer for a method when a row has none", () => {
    const r = parseSteamLicences("22 Dec, 2026\nClockwork Orchard\nPrivacy Policy\nLegal\n");
    expect(r.rows).toEqual([{ date: "2026-12-22", name: "Clockwork Orchard", method: "", skip: null }]);
    expect(r.ignoredLines).toBe(2);
  });

  it("counts lines it can't read and drops impossible dates", () => {
    const r = parseSteamLicences("31 Feb, 2025\tNo Such Day\tRetail\n2 Mar, 2025\tReal Day\tRetail\nnonsense");
    expect(r.rows.map((x) => x.name)).toEqual(["Real Day"]);
    expect(r.ignoredLines).toBe(2);
    expect(parseSteamLicences("").rows).toEqual([]);
  });

  it("reads English date forms", () => {
    for (const s of ["12 Dec, 2026", "12 December 2026", "Dec 12, 2026", "December 12, 2026", "2026-12-12"]) expect(readLicenceDate(s)).toEqual({ iso: "2026-12-12" });
    expect(readLicenceDate("13/04/2025")).toEqual({ iso: "2025-04-13" });
    expect(readLicenceDate("04/13/2025")).toEqual({ iso: "2025-04-13" });
    expect(readLicenceDate("05.05.2025")).toEqual({ iso: "2025-05-05" });
    expect(readLicenceDate("12 Smarch, 2026")).toBeNull();
    expect(readLicenceDate("Steam Store")).toBeNull();
  });

  it("asks instead of guessing an order for numeric dates", () => {
    const text = "03/04/2025\tClockwork Orchard\tRetail\n25/04/2025\tHarbour Lights\tRetail";
    const r = parseSteamLicences(text);
    expect(r.ambiguousDate).toBe("03/04/2025");
    expect(r.rows).toEqual([]);
    expect(parseSteamLicences(text, "dmy").rows.map((x) => x.date)).toEqual(["2025-04-03", "2025-04-25"]);
    expect(parseSteamLicences(text, "mdy").rows.map((x) => x.date)).toEqual(["2025-03-04", "2025-04-25"]);
  });

  it("limits the number of rows", () => {
    const r = parseSteamLicences("1 Jan, 2025\tG\tRetail\n".repeat(MAX_LICENCE_ROWS + 1));
    expect(r.tooMany).toBe(true);
    expect(r.rows).toHaveLength(MAX_LICENCE_ROWS);
  });

  it("stays quick on long hostile lines", () => {
    const nasty = [" ".repeat(200_000) + "x", "1 Jan, 2025\t" + "Day 1 ".repeat(50_000), "Remove" + "-".repeat(200_000), "a\t".repeat(100_000), "1".repeat(200_000)].join("\n");
    const start = performance.now();
    for (const x of parseSteamLicences(nasty).rows) cleanLicenceName(x.name);
    cleanLicenceName(" -".repeat(100_000));
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe("licence names", () => {
  it("drops marks, region and format tags and box editions", () => {
    expect(cleanLicenceName("Harbour® Lights™ - Retail - [Digital] (RoW)")).toBe("Harbour Lights");
    expect(cleanLicenceName("Harbour Lights Steam Store and Retail Key")).toBe("Harbour Lights");
    expect(cleanLicenceName("Harbour 3 & Dark Docks - Day 1 Steelbook Edition - [Physical] (RoW)")).toBe("Harbour 3 & Dark Docks");
    expect(cleanLicenceName("Harbour Lights (2008)")).toBe("Harbour Lights (2008)");
    expect(cleanLicenceName("Deluxe Ski Jump")).toBe("Deluxe Ski Jump");
  });

  it("drops an edition only as a suffix", () => {
    expect(stripLicenceEdition("Harbour II - Ultimate Edition")).toBe("Harbour II");
    expect(stripLicenceEdition("Harbour: Legacy Edition")).toBe("Harbour");
    expect(stripLicenceEdition("Harbour Deluxe Edition")).toBe("Harbour");
    expect(stripLicenceEdition("Peg Deluxe")).toBe("Peg Deluxe");
    expect(stripLicenceEdition("The Gold Edition")).toBe("The Gold Edition");
  });

  it("knows add-ons", () => {
    for (const s of ["Harbour - Season Pass", "Harbour Soundtrack", "Harbour: Winter Expansion", "Harbour DLC"]) expect(isAddOnLicence(s), s).toBe(true);
    for (const s of ["Harbour Lights", "The Party Pack 3", "Ghost Tales"]) expect(isAddOnLicence(s), s).toBe(false);
  });

  it("only ticks a date that isn't later than what the tracker knows", () => {
    expect(licenceDateCheck("2025-01-02", null, null)).toBe("ok");
    expect(licenceDateCheck("2025-01-02", "2026-01-01", "2026-02-01")).toBe("ok");
    expect(licenceDateCheck("2025-01-02", "2025-01-02", null)).toBe("already");
    expect(licenceDateCheck("2026-03-01", "2026-01-01", null)).toBe("after-added");
    expect(licenceDateCheck("2026-03-01", "2026-04-01", "2026-02-01")).toBe("after-play");
  });

  it("leaves a wishlist game unticked, and takes a later date over a wishlist one once it is owned", () => {
    expect(licenceDateCheck("2025-01-02", "2026-01-01", null, { onWishlist: true })).toBe("wishlist");
    expect(licenceDateCheck("2025-01-02", null, null, { onWishlist: true })).toBe("wishlist");
    expect(licenceDateCheck("2026-03-01", "2026-03-01", null, { onWishlist: true })).toBe("already");
    expect(licenceDateCheck("2026-03-01", "2026-01-01", null, { wishlistDate: true })).toBe("ok");
    expect(licenceDateCheck("2026-03-01", "2026-01-01", "2026-02-01", { wishlistDate: true })).toBe("after-play");
  });
});

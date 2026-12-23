import { describe, expect, it } from "vitest";
import { applyPrefs, isDefaultPrefs, moveColumn, parsePrefs, readPrefs, storePrefs, toggleColumn, type ColumnPrefs } from "./columnPrefs.ts";
import { flexCap, resizeColumn, tableLayout, widthLimits } from "./columnWidths.ts";

const none: ColumnPrefs = { hidden: [], order: [] };
const cols = [
  { id: "pick", width: 52, frozen: true },
  { id: "title", frozen: true },
  { id: "a", width: 100 },
  { id: "b", width: 90, minWidth: 80 },
  { id: "actions", width: 76 },
];
const opts = { lead: 40, flexMin: 240, minWidth: 1000 };
const widths = (p: ColumnPrefs, o: Partial<Parameters<typeof tableLayout>[2]> = {}) => tableLayout(cols, p, { ...opts, ...o }).cols.map((c) => c.width);

describe("stored widths", () => {
  it("reads the old format, which has none", () => {
    const p = parsePrefs('{"hidden":["a"],"order":["b","a"]}');
    expect(p).toEqual({ hidden: ["a"], order: ["b", "a"] });
    expect(p.widths).toBeUndefined();
  });
  it("keeps usable numbers and ignores the rest", () => {
    const p = parsePrefs(JSON.stringify({ widths: { a: 130.6, b: "90", c: -5, d: null, e: 0 }, hold: "300" }));
    expect(p.widths).toEqual({ a: 131 });
    expect(p.hold).toBeUndefined();
    for (const bad of [7, "x", [1, 2], null, {}]) expect(parsePrefs(JSON.stringify({ widths: bad })).widths).toBeUndefined();
    // A held title width only means something beside sized columns.
    expect(parsePrefs('{"hold":300}').hold).toBeUndefined();
  });
  it("counts widths as a change, so Reset is offered", () => {
    expect(isDefaultPrefs(none)).toBe(true);
    expect(isDefaultPrefs({ ...none, widths: { a: 130 } })).toBe(false);
  });
  it("survives moving and hiding columns", () => {
    const list = cols.map((c) => ({ ...c, header: c.id === "actions" ? "" : c.id }));
    const p: ColumnPrefs = { ...none, widths: { a: 130 }, hold: 300 };
    expect(toggleColumn(p, "b", false)).toMatchObject({ widths: { a: 130 }, hold: 300, hidden: ["b"] });
    expect(moveColumn(list, p, "a", 1)).toMatchObject({ widths: { a: 130 }, hold: 300, order: ["b", "a"] });
    // Widths alone don't rebuild the column list.
    expect(applyPrefs(list, p)).toBe(list);
  });
  it("sizing a column in a look with hidden columns doesn't store that look's choice", () => {
    const fresh = readPrefs(null, ["a"]);
    expect(fresh.hidden).toEqual(["a"]);
    const stored = storePrefs({ ...fresh, widths: { b: 120 } });
    expect(JSON.parse(stored)).toEqual({ widths: { b: 120 } });
    expect(readPrefs(stored, ["a"])).toMatchObject({ hidden: ["a"], widths: { b: 120 } });
    expect(readPrefs(stored).hidden).toEqual([]);
    // Choosing columns there is stored as before, and "Reset to default" shows everything.
    expect(readPrefs(storePrefs(toggleColumn(fresh, "b", false)), ["a"]).hidden).toEqual(["a", "b"]);
    expect(readPrefs(storePrefs(none), ["a"]).hidden).toEqual([]);
  });
});

describe("limits and layout", () => {
  it("never makes a column's normal width impossible", () => {
    expect(widthLimits({ id: "pick", width: 52, frozen: true })).toEqual({ min: 52, max: 160 });
    expect(widthLimits({ id: "a", width: 100 })).toEqual({ min: 72, max: 640 });
    expect(widthLimits({ id: "b", width: 190, minWidth: 80 })).toEqual({ min: 80, max: 640 });
    expect(widthLimits({ id: "title" })).toEqual({ min: 180, max: 1600 });
  });
  it("is the page's own layout with nothing saved", () => {
    const l = tableLayout(cols, none, opts);
    expect(l.cols.map((c) => c.width)).toEqual([52, undefined, 100, 90, 76]);
    expect(l).toMatchObject({ filler: false, minWidth: 1000, lefts: [40, 92] });
    expect(tableLayout(cols, none, { ...opts, minWidth: 0 }).minWidth).toBe(40 + 52 + 240 + 100 + 90 + 76);
  });
  it("applies saved widths within limits, leaving unknown ids and the row actions alone", () => {
    expect(widths({ ...none, widths: { a: 5000, b: 1, actions: 300, zz: 200 } })).toEqual([52, undefined, 640, 80, 76]);
  });
  it("is as narrow as its columns add up to once one is sized, or as the held title needs", () => {
    expect(tableLayout(cols, { ...none, widths: { a: 130 } }, opts).minWidth).toBe(40 + 52 + 240 + 130 + 90 + 76);
    expect(tableLayout(cols, { ...none, widths: { a: 130 }, hold: 500 }, opts).minWidth).toBe(40 + 52 + 500 + 130 + 90 + 76);
  });
  it("adds a filler and moves the frozen offsets when the title and a frozen column are sized", () => {
    const l = tableLayout(cols, { ...none, widths: { title: 300, pick: 80 } }, opts);
    expect(l).toMatchObject({ filler: true, lefts: [40, 120], minWidth: 40 + 80 + 300 + 100 + 90 + 76 });
  });
  it("never lets a frozen title cover all of what scrolls", () => {
    expect(flexCap(cols, { lead: 40, view: 700 })).toBe(700 - 40 - 52 - 76 - 160);
    expect(flexCap(cols, { lead: 40, view: 300 })).toBe(180);
    expect(widths({ ...none, widths: { title: 900 } }, { view: 700 })[1]).toBe(372);
  });
});

describe("resizeColumn", () => {
  const title = { id: "title", width: 400 };
  it("holds the title's width only when the table then overflows", () => {
    expect(resizeColumn(none, "a", 130, title, true)).toEqual({ ...none, widths: { a: 130 }, hold: 400 });
    expect(resizeColumn({ ...none, widths: { a: 130 }, hold: 400 }, "a", 90, title, false)).toEqual({ ...none, widths: { a: 90 } });
  });
  it("needs no hold once the title has a width of its own", () => {
    expect(resizeColumn({ ...none, widths: { a: 130 }, hold: 400 }, "title", 300, title, true)).toEqual({ ...none, widths: { a: 130, title: 300 } });
    expect(resizeColumn({ ...none, widths: { title: 300 } }, "a", 130, title, true).hold).toBeUndefined();
  });
  it("puts one column back, and everything once the last one is reset", () => {
    const p: ColumnPrefs = { hidden: ["b"], order: [], widths: { a: 130, title: 300 } };
    const one = resizeColumn(p, "title", undefined, title, false);
    expect(one).toEqual({ hidden: ["b"], order: [], widths: { a: 130 } });
    expect(resizeColumn(one, "a", undefined, title, true)).toEqual({ hidden: ["b"], order: [] });
  });
});

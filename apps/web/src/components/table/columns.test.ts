import { describe, expect, it } from "vitest";
import { applyPrefs, defaultPrefs, hideAlso, isDefaultPrefs, listForMenu, moveColumn, orderedIds, parsePrefs, readPrefs, storePrefs, toggleColumn } from "./columnPrefs.ts";
import { csvField, toCsv } from "./csv.ts";
import { csvText } from "./exportCsv.ts";

const col = (id: string, extra: object = {}) => ({ id, header: id.toUpperCase(), ...extra });
const cols = [col("pick", { frozen: true }), col("title"), col("a"), col("b"), col("c"), col("actions", { header: "" })];
const ids = (c: { id: string }[]) => c.map((x) => x.id);

describe("parsePrefs", () => {
  it("falls back on bad input", () => {
    for (const raw of [null, "", "{", "7", "null", "[]"]) expect(parsePrefs(raw)).toEqual({ hidden: [], order: [] });
  });
  it("keeps only strings and drops duplicates", () => {
    expect(parsePrefs(JSON.stringify({ hidden: ["a", 3, "a"], order: "x" }))).toEqual({ hidden: ["a"], order: [] });
  });
});

describe("a table with columns hidden from the start", () => {
  it("counts that set as the default, and goes back to it on reset", () => {
    expect(isDefaultPrefs(readPrefs(null, ["a"]), ["a"])).toBe(true);
    expect(isDefaultPrefs({ hidden: [], order: [] }, ["a"])).toBe(false);
    expect(readPrefs(storePrefs(defaultPrefs(["a"])), ["a"]).hidden).toEqual(["a"]);
  });
  it("hides a new set once for someone who chose columns, and leaves the others to the default", () => {
    expect(hideAlso(null, ["pick"])).toBeNull();
    expect(hideAlso(JSON.stringify({ widths: { a: 90 } }), ["pick"])).toBeNull();
    expect(parsePrefs(hideAlso(JSON.stringify({ hidden: ["b"], order: ["b", "a"], widths: { a: 90 } }), ["pick", "b"]))).toEqual({ hidden: ["b", "pick"], order: ["b", "a"], widths: { a: 90 } });
  });
});

describe("orderedIds", () => {
  it("drops removed ids and puts new ones after their default predecessor", () => {
    expect(orderedIds(["a", "n", "b", "c"], ["c", "gone", "a", "b"])).toEqual(["c", "a", "n", "b"]);
  });
  it("puts a new first column first", () => {
    expect(orderedIds(["n", "a", "b"], ["b", "a"])).toEqual(["n", "b", "a"]);
  });
});

describe("applyPrefs", () => {
  it("returns the columns untouched for default prefs", () => {
    expect(applyPrefs(cols, { hidden: [], order: [] })).toBe(cols);
  });
  it("reorders and hides movable columns while fixed ones keep their place", () => {
    expect(ids(applyPrefs(cols, { hidden: ["a"], order: ["c", "a", "b"] }))).toEqual(["pick", "title", "c", "b", "actions"]);
  });
  it("never hides fixed columns, and ignores unknown ids", () => {
    expect(ids(applyPrefs(cols, { hidden: ["title", "pick", "actions", "zzz"], order: ["zzz", "c", "b"] }))).toEqual(["pick", "title", "a", "c", "b", "actions"]);
  });
});

describe("moveColumn and toggleColumn", () => {
  it("moves within the movable list and stops at the ends", () => {
    const p = moveColumn(cols, { hidden: [], order: [] }, "b", -1);
    expect(listForMenu(cols, p).map((c) => c.id)).toEqual(["b", "a", "c"]);
    expect(moveColumn(cols, p, "b", -1)).toBe(p);
    expect(moveColumn(cols, p, "title", 1)).toBe(p);
  });
  it("toggles hidden without duplicates", () => {
    const hidden = toggleColumn(toggleColumn({ hidden: [], order: [] }, "a", false), "a", false);
    expect(hidden.hidden).toEqual(["a"]);
    expect(toggleColumn(hidden, "a", true).hidden).toEqual([]);
  });
});

describe("csv", () => {
  it("quotes commas, quotes, newlines and edge spaces", () => {
    expect(csvField("plain")).toBe("plain");
    expect(csvField('say "hi", ok')).toBe('"say ""hi"", ok"');
    expect(csvField("a\nb")).toBe('"a\nb"');
    expect(csvField(" x")).toBe('" x"');
    expect(csvField(null)).toBe("");
    expect(csvField(0)).toBe("0");
  });
  it("joins rows with CRLF", () => {
    expect(toCsv(["a", "b"], [[1, "x,y"]])).toBe('a,b\r\n1,"x,y"\r\n');
  });
  it("exports shown columns with csv, then sort, then facet fallbacks, and skips the actions column", () => {
    type R = { t: string; n: number | null; tags: string[] };
    const out = csvText<R>(
      [
        { header: "Title", csv: (r) => r.t },
        { header: "N", sort: (r) => r.n },
        { header: "Tags", filter: { value: (r) => r.tags } },
        { header: "" },
      ],
      [{ t: "Hades, II", n: 3, tags: ["a", "b"] }, { t: "=SUM(1)", n: null, tags: [] }],
    );
    expect(out).toBe('Title,N,Tags\r\n"Hades, II",3,a; b\r\n\'=SUM(1),,\r\n');
  });
});

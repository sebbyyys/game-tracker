import { describe, expect, it } from "vitest";
import { parseList, planRows, splitDelimited } from "./importList.ts";

describe("parseList", () => {
  it("reads a CSV with a header, any column order and case, quotes and dates", () => {
    const r = parseList('Description,NAME,Hidden,Achieved,Unlocked On,Rarity\n"Win, then rest",First Win,yes,true,2026-12-01,12.5%\nOpen the door,Door,,no,,');
    expect(r.errors).toEqual([]);
    expect(r.rows).toEqual([
      { name: "First Win", description: "Win, then rest", hidden: true, unlocked: true, unlockedOn: "2026-12-01", rarityPct: 12.5 },
      { name: "Door", description: "Open the door" },
    ]);
  });
  it("reads a TSV with a header and flags unknown columns, bad values and nameless rows", () => {
    const r = parseList("title\tdesc\tfoo\tstatus\nA\tDo A\tx\tLocked\n\tno name\t\t\nB\t\t\tmaybe");
    expect(r.rows).toEqual([{ name: "A", description: "Do A" }, { name: "B" }]);
    expect(r.errors.join("\n")).toMatch(/Ignored columns: foo/);
    expect(r.errors.join("\n")).toMatch(/Line 3: no name/);
    expect(r.errors.join("\n")).toMatch(/Line 4: couldn't read unlocked "maybe"/);
  });
  it("reads a headerless two-column CSV and TSV", () => {
    expect(parseList("One,Do one\nTwo,\"Do two, twice\"").rows).toEqual([{ name: "One", description: "Do one" }, { name: "Two", description: "Do two, twice" }]);
    expect(parseList("One\tDo one\nTwo\tDo two").rows).toEqual([{ name: "One", description: "Do one" }, { name: "Two", description: "Do two" }]);
  });
  it("reads plain text: name line, optional description line, blank lines between", () => {
    const r = parseList("First Win\nWin a match.\n\nSecret\n\n\nLong One\nLine a\nline b\n");
    expect(r.rows).toEqual([{ name: "First Win", description: "Win a match." }, { name: "Secret" }, { name: "Long One", description: "Line a line b" }]);
  });
  it("treats a list with no blank lines as one name per line, even with commas", () => {
    expect(parseList("Hello, World\nAnother one").rows).toEqual([{ name: "Hello, World" }, { name: "Another one" }]);
  });
  it("reads a JSON array, or an object with achievements", () => {
    const j = '[{"name":"A","description":"Do A","hidden":true,"unlocked":true},{"Title":"B","percent":3},{"nope":1},5]';
    const r = parseList(j);
    expect(r.rows).toEqual([{ name: "A", description: "Do A", hidden: true, unlocked: true }, { name: "B", rarityPct: 3 }]);
    expect(r.errors).toHaveLength(2);
    expect(parseList('{"achievements":[{"name":"Z"}]}').rows).toEqual([{ name: "Z" }]);
    expect(parseList("[oops").errors[0]).toMatch(/valid JSON/);
  });
  it("copes with a BOM, CRLF, empty input and too many rows", () => {
    expect(parseList("﻿name,desc\r\nA,B\r\n").rows).toEqual([{ name: "A", description: "B" }]);
    expect(parseList("   ")).toEqual({ rows: [], errors: [] });
    const big = parseList(Array.from({ length: 2100 }, (_, i) => `n${i}`).join("\n"));
    expect(big.rows).toHaveLength(2000);
    expect(big.errors[0]).toMatch(/first 2000/);
  });
  it("splits quoted cells with newlines and doubled quotes", () => {
    expect(splitDelimited('a,"b ""q""\nc",d', ",")).toEqual([["a", 'b "q"\nc', "d"]]);
  });
});

describe("planRows", () => {
  it("marks new, will update (empty description only) and already there; dedupes names", () => {
    const plan = planRows(
      [{ name: "New One" }, { name: "mine", description: "Theirs" }, { name: "Blank", description: "Fill" }, { name: "Same" }, { name: " new  one" }],
      [{ name: "Mine", description: "Mine" }, { name: "blank" }, { name: "Same", description: "x" }],
    );
    expect(plan.map((p) => [p.row.name, p.state])).toEqual([["New One", "new"], ["mine", "there"], ["Blank", "update"], ["Same", "there"]]);
  });
});

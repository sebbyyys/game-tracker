import { describe, expect, it } from "vitest";
import { recount } from "../tags/helpers.ts";
import { applyFilters, facetCounts, type FacetColumn } from "./facets.ts";

type Row = { platform: string; priority: string; tags: string[] };
const rows: Row[] = [
  { platform: "PC", priority: "High", tags: ["a"] },
  { platform: "PC", priority: "Low", tags: ["a", "b"] },
  { platform: "Switch", priority: "Low", tags: [] },
];
const platform: FacetColumn<Row> = { id: "platform", filter: { value: (r) => r.platform } };
const priority: FacetColumn<Row> = { id: "priority", filter: { value: (r) => r.priority, order: ["High", "Low"] } };
const tags: FacetColumn<Row> = { id: "tags", filter: { value: (r) => r.tags } };
const columns = [platform, priority, tags];

describe("applyFilters", () => {
  it("applies every column filter, or all but one", () => {
    const filters = { platform: ["PC"], priority: ["Low"] };
    expect(applyFilters(rows, columns, filters)).toEqual([rows[1]]);
    expect(applyFilters(rows, columns, filters, "platform")).toEqual([rows[1], rows[2]]);
    expect(applyFilters(rows, columns, filters, "priority")).toEqual([rows[0], rows[1]]);
  });
  it("ignores empty and unknown filters, and matches any value of a list", () => {
    expect(applyFilters(rows, columns, { platform: [], nope: ["x"] })).toBe(rows);
    expect(applyFilters(rows, columns, { tags: ["b"] })).toEqual([rows[1]]);
  });
});

describe("facetCounts", () => {
  it("counts the matching rows and keeps choices that give nothing", () => {
    expect(facetCounts(platform, rows, rows.slice(0, 2))).toEqual([["PC", 2], ["Switch", 0]]);
  });
  it("keeps a selected value that no row has, and follows the column's order", () => {
    expect(facetCounts(priority, rows, [rows[1]!], ["High", "Someday"])).toEqual([["High", 0], ["Low", 1], ["Someday", 0]]);
  });
});

describe("recount", () => {
  it("keeps the tags and their order and counts the matching games", () => {
    expect(recount([{ name: "Co-op" }, { name: "Short" }], [{ tags: ["short"] }, { tags: [] }])).toEqual([{ name: "Co-op", count: 0 }, { name: "Short", count: 1 }]);
  });
});

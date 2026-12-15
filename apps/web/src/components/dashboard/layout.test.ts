import { describe, expect, it } from "vitest";
import { defaultLayout, isVisible, moveShown, parseLayout, setShown } from "./layout.ts";
import { PANELS } from "./panels.ts";

describe("dashboard layout", () => {
  it("defaults to the built-in arrangement with optional charts hidden", () => {
    const l = defaultLayout();
    expect(l.order[0]).toBe("suggestions");
    expect(isVisible(l, "facts")).toBe(true);
    expect(isVisible(l, "heatmap")).toBe(false);
  });
  it("survives bad JSON, unknown ids and wrong types", () => {
    expect(parseLayout("{nope")).toEqual(defaultLayout());
    expect(parseLayout("42")).toEqual(defaultLayout());
    const l = parseLayout(JSON.stringify({ order: ["x", "facts", "facts", 3], vis: { x: true, facts: "no", goal: false } }));
    expect(l.order).toHaveLength(PANELS.length);
    expect(new Set(l.order).size).toBe(PANELS.length);
    expect(l.vis).toEqual({ goal: false });
  });
  it("puts panels the save has not seen at their default spot", () => {
    const saved = JSON.stringify({ order: ["facts", "upnext"], vis: {} });
    const l = parseLayout(saved);
    expect(l.order.indexOf("hoursweek")).toBe(l.order.indexOf("facts") + 1);
    expect(l.order).toHaveLength(PANELS.length);
  });
  it("moves past hidden panels and stops at the ends", () => {
    let l = setShown(defaultLayout(), "nowplaying", false);
    l = moveShown(l, "goal", -1);
    expect(l.order.indexOf("goal")).toBeLessThan(l.order.indexOf("suggestions") + 2);
    expect(moveShown(l, "goal", -1).order.indexOf("goal")).toBe(0);
    expect(moveShown(defaultLayout(), "suggestions", -1)).toEqual(defaultLayout());
  });
});

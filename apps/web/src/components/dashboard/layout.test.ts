import { describe, expect, it } from "vitest";
import { defaultLayout, isVisible, layoutKey, moveShown, moveTarget, moveTo, parseLayout, setShown, setSize, sizeOf } from "./layout.ts";
import { PANELS } from "./panels.ts";

/** Classic's panels: all but the ones only some look has. */
const CLASSIC = PANELS.filter((p) => !p.only);

describe("dashboard layout", () => {
  it("defaults to the built-in arrangement with optional charts hidden", () => {
    const l = defaultLayout();
    expect(l.order[0]).toBe("hero");
    expect(isVisible(l, "facts")).toBe(true);
    expect(isVisible(l, "heatmap")).toBe(false);
  });
  it("survives bad JSON, unknown ids and wrong types", () => {
    expect(parseLayout("{nope")).toEqual(defaultLayout());
    expect(parseLayout("42")).toEqual(defaultLayout());
    const l = parseLayout(JSON.stringify({ order: ["x", "facts", "facts", 3], vis: { x: true, facts: "no", goal: false } }));
    expect(l.order).toHaveLength(CLASSIC.length);
    expect(new Set(l.order).size).toBe(CLASSIC.length);
    expect(l.vis).toEqual({ goal: false });
  });
  it("puts panels the save has not seen at their default spot", () => {
    const saved = JSON.stringify({ order: ["facts", "upnext"], vis: {} });
    const l = parseLayout(saved);
    expect(l.order.indexOf("hoursweek")).toBe(l.order.indexOf("facts") + 1);
    expect(l.order).toHaveLength(CLASSIC.length);
  });
  it("moves past hidden panels and stops at the ends", () => {
    let l = setShown(defaultLayout(), "nowplaying", false);
    l = moveShown(l, "goal", -1);
    expect(l.order.indexOf("goal")).toBeLessThan(l.order.indexOf("onthisday") + 1);
    expect(moveShown(moveShown(l, "goal", -1), "goal", -1).order.indexOf("goal")).toBe(0);
    expect(moveShown(defaultLayout(), "hero", -1)).toEqual(defaultLayout());
  });
  it("loads layouts saved before sizes existed, with every card small", () => {
    const l = parseLayout(JSON.stringify({ order: ["facts", "upnext"], vis: { goal: false } }));
    expect(l.size).toEqual({});
    expect(sizeOf(l, "facts")).toBe("s");
    expect(l.vis).toEqual({ goal: false });
  });
  it("keeps valid sizes and drops bad ones", () => {
    const l = parseLayout(JSON.stringify({ order: [], vis: {}, size: { facts: "w", upnext: "m", scores: "s", recent: "huge", nope: "w" } }));
    expect(l.size).toEqual({ facts: "w", upnext: "m" });
    expect(parseLayout(JSON.stringify({ size: [1] })).size).toEqual({});
  });
  it("sets a size and small clears it", () => {
    let l = setSize(defaultLayout(), "facts", "w");
    expect(sizeOf(l, "facts")).toBe("w");
    l = setSize(l, "facts", "s");
    expect(l).toEqual(defaultLayout());
  });
  it("drops a panel before or after another", () => {
    const l = defaultLayout();
    const a = moveTo(l, "facts", "upnext", false);
    expect(a.order.indexOf("facts")).toBe(a.order.indexOf("upnext") - 1);
    const b = moveTo(l, "suggestions", "recent", true);
    expect(b.order.indexOf("suggestions")).toBe(b.order.indexOf("recent") + 1);
    expect(b.order).toHaveLength(l.order.length);
    expect(moveTo(l, "facts", "facts", true)).toBe(l);
    expect(moveTo(l, "onthisday", "nowplaying", false)).toBe(l);
  });
});

describe("dashboard layout per style", () => {
  it("keeps Classic's default exactly as it was, with the hub panels off", () => {
    const l = defaultLayout();
    expect(l.vis).toEqual({});
    for (const id of ["continue", "rhythm", "kpis", "achievements", "deal"]) expect(isVisible(l, id)).toBe(false);
    expect(isVisible(l, "nowplaying")).toBe(true);
    expect(isVisible(l, "upnext")).toBe(true);
  });
  it("starts Midnight on the hub and leaves out what it replaces", () => {
    const l = defaultLayout(PANELS, "midnight");
    for (const id of ["hero", "leftoff", "kpis", "goal", "rhythm", "achievements", "deal"]) expect(isVisible(l, id)).toBe(true);
    // The hero shows what Continue playing did.
    for (const id of ["continue", "nowplaying", "finished", "backlog", "upnext"]) expect(isVisible(l, id)).toBe(false);
    expect(l.order.slice(0, 2)).toEqual(["hero", "leftoff"]);
    expect(l.order.indexOf("kpis")).toBeLessThan(l.order.indexOf("goal"));
    // Lamplight-only panels (picks, latest) are not part of Midnight.
    expect([...l.order].sort()).toEqual(PANELS.filter((p) => !p.only || p.only.includes("midnight")).map((p) => p.id).sort());
    expect(isVisible(l, "goal")).toBe(true);
    expect(parseLayout(null, PANELS, "midnight")).toEqual(l);
  });
  it("keeps one key per style, and Classic's key is unchanged", () => {
    expect(layoutKey("classic")).toBe("gt.dashboard.layout");
    expect(layoutKey("midnight")).not.toBe(layoutKey("classic"));
  });
  it("gives the new looks their own key and default, with Where you left off on", () => {
    expect(layoutKey("lamplight")).toBe("gt.dashboard.layout.lamplight");
    expect(layoutKey("handheld")).toBe("gt.dashboard.layout.handheld");
    expect(layoutKey("midnight")).toBe("gt.dashboard.layout.midnight");
    for (const look of ["midnight", "lamplight", "handheld"] as const) expect(isVisible(defaultLayout(PANELS, look), "leftoff")).toBe(true);
    expect(isVisible(defaultLayout(PANELS, "classic"), "leftoff")).toBe(false);
  });
  it("shows the new panel on a saved Midnight layout, and leaves it hidden once hidden", () => {
    const order = PANELS.filter((p) => !p.only || p.only.includes("midnight")).map((p) => p.id).filter((id) => id !== "leftoff").reverse();
    const l = parseLayout(JSON.stringify({ order, vis: { goal: false, continue: true } }), PANELS, "midnight");
    expect(l.order.indexOf("leftoff")).toBe(l.order.indexOf("hero") + 1);
    expect(l.order.filter((id) => id !== "leftoff")).toEqual(order);
    expect(l.vis).toEqual({ goal: false, continue: true, leftoff: true });
    expect(isVisible(parseLayout(JSON.stringify(setShown(l, "leftoff", false)), PANELS, "midnight"), "leftoff")).toBe(false);
  });
  it("adds the new panel to a saved layout hidden, keeping the rest", () => {
    const saved = JSON.stringify({ order: PANELS.map((p) => p.id).filter((id) => id !== "leftoff").reverse(), vis: { goal: false } });
    const l = parseLayout(saved);
    expect(l.order.indexOf("leftoff")).toBe(l.order.indexOf("hero") + 1);
    expect(isVisible(l, "leftoff")).toBe(false);
    expect(l.vis).toEqual({ goal: false });
  });
  it("starts Lamplight in its own order, with its own panels, which no other look lists", () => {
    const l = defaultLayout(PANELS, "lamplight");
    expect(l.order.filter((id) => isVisible(l, id))).toEqual(["hero", "leftoff", "suggestions", "onthisday", "goal", "sessions", "picks", "latest", "recent"]);
    expect(l.order).toHaveLength(PANELS.length);
    expect(parseLayout(JSON.stringify({ order: ["picks", "hero"] }), PANELS).order).not.toContain("picks");
  });
  it("moves a hub panel only within its own column", () => {
    const l = setShown(defaultLayout(PANELS, "midnight"), "continue", true);
    const group = (id: string) => { const d = PANELS.find((p) => p.id === id); return d?.kind === "hub" ? `hub-${d.col}` : "flow"; };
    expect(moveTarget(l, "rhythm", -1, group)).toBe("continue");
    expect(moveTarget(l, "rhythm", 1, group)).toBeUndefined();
    expect(moveTarget(l, "kpis", -1, group)).toBeUndefined();
    expect(moveTarget(l, "kpis", 1, group)).toBe("achievements");
    expect(moveShown(l, "kpis", 1, group).order.indexOf("kpis")).toBeGreaterThan(moveShown(l, "kpis", 1, group).order.indexOf("achievements"));
  });
  it("shows Looking back in every look, right after the hero panels, and Backlog age, Genres and New or older games in Classic only", () => {
    for (const look of ["classic", "midnight", "lamplight", "handheld"] as const) {
      const l = defaultLayout(PANELS, look);
      expect(isVisible(l, "onthisday")).toBe(true);
      expect(l.order.indexOf("onthisday")).toBe(l.order.indexOf("suggestions") + 1);
      expect(isVisible(l, "backlogage")).toBe(look === "classic");
      expect(isVisible(l, "genres")).toBe(look === "classic");
      expect(isVisible(l, "releaseage")).toBe(look === "classic");
    }
    const classic = defaultLayout().order;
    expect(classic.indexOf("backlogage")).toBe(classic.indexOf("breakdown") + 1);
    expect(classic.indexOf("genres")).toBe(classic.indexOf("backlogage") + 1);
    expect(classic.indexOf("releaseage")).toBe(classic.indexOf("genres") + 1);
  });
  it("slots the new panels into layouts saved before them, as each look starts them", () => {
    for (const look of ["classic", "midnight", "lamplight", "handheld"] as const) {
      const before = defaultLayout(PANELS, look).order.filter((id) => id !== "onthisday" && id !== "backlogage" && id !== "genres" && id !== "releaseage");
      const l = parseLayout(JSON.stringify({ order: before, vis: { goal: false } }), PANELS, look);
      expect(l.order.indexOf("onthisday")).toBe(l.order.indexOf("suggestions") + 1);
      expect(l.order.indexOf("backlogage")).toBe(l.order.indexOf("breakdown") + 1);
      expect(l.order.indexOf("genres")).toBe(l.order.indexOf("backlogage") + 1);
      expect(l.order.indexOf("releaseage")).toBe(l.order.indexOf("genres") + 1);
      expect(isVisible(l, "releaseage")).toBe(look === "classic");
      expect(isVisible(l, "onthisday")).toBe(true);
      expect(isVisible(l, "backlogage")).toBe(look === "classic");
      expect(isVisible(l, "genres")).toBe(look === "classic");
      expect(isVisible(l, "goal")).toBe(false);
    }
  });
});

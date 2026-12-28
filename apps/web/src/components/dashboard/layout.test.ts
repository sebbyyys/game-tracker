import { describe, expect, it } from "vitest";
import { defaultLayout, isVisible, lampSpans, LAYOUT_VERSION, layoutKey, moveShown, moveTarget, moveTo, parseLayout, setShown, setSize, sizeOf, type Layout } from "./layout.ts";
import { PANELS } from "./panels.ts";

/** Classic's panels: all but the ones only some look has. */
const CLASSIC = PANELS.filter((p) => !p.only);
const shown = (l: Layout) => l.order.filter((id) => isVisible(l, id));

describe("dashboard layout", () => {
  it("defaults to the built-in arrangement with optional charts hidden", () => {
    const l = defaultLayout();
    expect(l.order[0]).toBe("hero");
    expect(isVisible(l, "stats")).toBe(true);
    expect(isVisible(l, "heatmap")).toBe(false);
  });
  it("survives bad JSON, unknown ids and wrong types", () => {
    expect(parseLayout("{nope")).toEqual(defaultLayout());
    expect(parseLayout("42")).toEqual(defaultLayout());
    const l = parseLayout(JSON.stringify({ order: ["x", "facts", "facts", 3], vis: { x: true, facts: "no", goal: false }, v: 2 }));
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
    l = moveShown(l, "suggestions", -1);
    expect(l.order.indexOf("suggestions")).toBe(0);
    expect(moveShown(l, "suggestions", -1)).toBe(l);
    expect(moveShown(defaultLayout(), "hero", -1)).toEqual(defaultLayout());
  });
  it("loads layouts saved before sizes existed, with every card small", () => {
    const l = parseLayout(JSON.stringify({ order: ["facts", "upnext"], vis: { goal: false } }));
    expect(l.size).toEqual({});
    expect(sizeOf(l, "facts")).toBe("s");
    expect(l.vis).toMatchObject({ goal: false });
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
    expect(moveTo(l, "nowplaying", "suggestions", false)).toBe(l);
  });
});

describe("dashboard layout per style", () => {
  it("starts Classic short: the hero, the other games, Up next beside Recently finished, Stats and Coming soon", () => {
    const l = defaultLayout();
    expect(l.vis).toEqual({});
    expect(l.order.filter((id) => isVisible(l, id))).toEqual(["hero", "nowplaying", "suggestions", "upnext", "recent", "stats", "comingsoon"]);
    // Everything that left the default is still in the list, to add one by one.
    for (const id of ["onthisday", "facts", "sessions", "goal", "finished", "backlog", "breakdown", "backlogage", "genres", "releaseage", "scores", "platform", "timeline"]) expect(l.order).toContain(id);
  });
  it("starts Midnight short: the hero, Where you left off, two rows of two and the Stats card", () => {
    const l = defaultLayout(PANELS, "midnight");
    expect(shown(l)).toEqual(["hero", "leftoff", "suggestions", "rhythm", "upnext", "recent", "comingsoon", "stats"]);
    // What left the default is still in the list, to add one by one.
    for (const id of ["headline", "kpis", "goal", "achievements", "deal", "sessions"]) expect(l.order).toContain(id);
    // Lamplight-only panels (picks, latest) are not part of Midnight.
    expect([...l.order].sort()).toEqual(PANELS.filter((p) => !p.only || p.only.includes("midnight")).map((p) => p.id).sort());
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
    const order = PANELS.filter((p) => !p.only || p.only.includes("midnight")).map((p) => p.id).filter((id) => id !== "leftoff" && id !== "headline").reverse();
    const l = parseLayout(JSON.stringify({ order, vis: { goal: false, continue: true } }), PANELS, "midnight");
    expect(l.order.indexOf("leftoff")).toBe(l.order.indexOf("hero") + 2); // after the hero and its old sentence
    expect(l.order.filter((id) => id !== "leftoff" && id !== "headline")).toEqual(order);
    expect(l.vis).toMatchObject({ goal: false, continue: true, leftoff: true });
    expect(isVisible(parseLayout(JSON.stringify(setShown(l, "leftoff", false)), PANELS, "midnight"), "leftoff")).toBe(false);
  });
  it("adds the new panel to a saved layout hidden, keeping the rest", () => {
    const saved = JSON.stringify({ order: PANELS.map((p) => p.id).filter((id) => id !== "leftoff").reverse(), vis: { goal: false } });
    const l = parseLayout(saved);
    expect(l.order.indexOf("leftoff")).toBe(l.order.indexOf("hero") + 1);
    expect(isVisible(l, "leftoff")).toBe(false);
    expect(l.vis).toMatchObject({ goal: false });
  });
  it("starts Lamplight in its own order, with its own panels, which no other look lists", () => {
    const l = defaultLayout(PANELS, "lamplight");
    expect(shown(l)).toEqual(["hero", "leftoff", "suggestions", "goal", "picks", "recent", "stats"]);
    expect(l.order).toHaveLength(PANELS.filter((p) => !p.only || p.only.includes("lamplight")).length);
    expect(parseLayout(JSON.stringify({ order: ["picks", "hero"] }), PANELS).order).not.toContain("picks");
  });
  it("moves a hub panel only within its own column", () => {
    const l = ["continue", "kpis", "achievements"].reduce((all, id) => setShown(all, id, true), defaultLayout(PANELS, "midnight"));
    const group = (id: string) => { const d = PANELS.find((p) => p.id === id); return d?.kind === "hub" ? `hub-${d.col}` : "flow"; };
    expect(moveTarget(l, "rhythm", -1, group)).toBe("continue");
    expect(moveTarget(l, "rhythm", 1, group)).toBeUndefined();
    expect(moveTarget(l, "kpis", -1, group)).toBeUndefined();
    expect(moveTarget(l, "kpis", 1, group)).toBe("achievements");
    expect(moveShown(l, "kpis", 1, group).order.indexOf("kpis")).toBeGreaterThan(moveShown(l, "kpis", 1, group).order.indexOf("achievements"));
  });
  it("puts Looking back right after Suggestions, off until you add it, as are Backlog age, Genres and New or older games", () => {
    for (const look of ["classic", "midnight", "lamplight", "handheld"] as const) {
      const l = defaultLayout(PANELS, look);
      for (const id of ["onthisday", "backlogage", "genres", "releaseage"]) expect(isVisible(l, id)).toBe(false);
      expect(l.order.indexOf("onthisday")).toBe(l.order.indexOf("suggestions") + 1);
    }
    const classic = defaultLayout().order;
    expect(classic.indexOf("backlogage")).toBe(classic.indexOf("breakdown") + 1);
    expect(classic.indexOf("genres")).toBe(classic.indexOf("backlogage") + 1);
    expect(classic.indexOf("releaseage")).toBe(classic.indexOf("genres") + 1);
  });
  it("starts every look with the Stats card, and Handheld with one screen for the readouts", () => {
    for (const look of ["classic", "midnight", "lamplight", "handheld"] as const) expect(isVisible(defaultLayout(PANELS, look), "stats")).toBe(true);
    expect(shown(defaultLayout(PANELS, "handheld"))).toEqual(["hero", "leftoff", "suggestions", "stats", "upnext", "recent", "comingsoon"]);
    const m = defaultLayout(PANELS, "midnight");
    for (const id of ["sessions", "breakdown", "scores", "platform", "facts", "timeline"]) expect(isVisible(m, id)).toBe(false);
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

const LOOKS = ["classic", "midnight", "lamplight", "handheld"] as const;

describe("a dashboard saved before it got simpler", () => {
  /** What started shown then, in each look's own order. */
  const WAS: Record<string, string[]> = {
    classic: ["hero", "suggestions", "onthisday", "nowplaying", "goal", "finished", "backlog", "sessions", "upnext", "recent", "breakdown", "backlogage", "genres", "releaseage", "scores", "platform", "facts", "timeline", "comingsoon"],
    midnight: ["hero", "leftoff", "suggestions", "onthisday", "kpis", "goal", "rhythm", "achievements", "deal", "sessions", "recent", "breakdown", "scores", "platform", "facts", "timeline", "comingsoon"],
    lamplight: ["hero", "leftoff", "suggestions", "onthisday", "goal", "sessions", "picks", "latest", "recent"],
    handheld: ["hero", "leftoff", "suggestions", "onthisday", "goal", "sessions", "rhythm", "upnext", "recent", "kpis", "comingsoon"],
  };
  /** The choices each look wrote into a save before anyone chose anything. */
  const short = { nowplaying: false, finished: false, backlog: false, breakdown: false, scores: false, platform: false, facts: false, timeline: false, backlogage: false, genres: false, releaseage: false };
  const STARTED: Record<string, Record<string, boolean>> = {
    classic: {},
    midnight: { leftoff: true, continue: false, rhythm: true, kpis: true, achievements: true, deal: true, nowplaying: false, finished: false, backlog: false, upnext: false, backlogage: false, genres: false, releaseage: false },
    lamplight: { ...short, leftoff: true, upnext: false, comingsoon: false },
    handheld: { ...short, leftoff: true, rhythm: true, kpis: true },
  };
  for (const look of LOOKS) {
    it(`looks just as it did in ${look}, with Stats waiting under Add chart`, () => {
      // What the old code wrote after some changes: every id it knew, the look's and your own choices, sizes.
      const moved = [...WAS[look]!].reverse();
      const rest = defaultLayout(PANELS, look).order.filter((id) => id !== "stats" && id !== "headline" && !moved.includes(id));
      const saved = JSON.stringify({ order: [...moved, ...rest], vis: { ...STARTED[look], suggestions: false, heatmap: true }, size: { recent: "w" } });
      const l = parseLayout(saved, PANELS, look);
      // Midnight's sentence, part of its hero then, is a panel of its own now and follows it.
      const want = moved.filter((id) => id !== "suggestions").flatMap((id) => (id === "hero" && look === "midnight" ? [id, "headline"] : [id]));
      expect(shown(l).filter((id) => id !== "heatmap")).toEqual(want);
      expect(isVisible(l, "heatmap")).toBe(true);
      expect(isVisible(l, "stats")).toBe(false);
      expect(l.order).toContain("stats");
      expect(sizeOf(l, "recent")).toBe("w");
      // Saved again, it reads back the same.
      expect(parseLayout(JSON.stringify({ ...l, v: LAYOUT_VERSION }), PANELS, look)).toEqual(l);
    });
    it(`gives ${look} the new default when nothing was saved`, () => {
      expect(parseLayout(null, PANELS, look)).toEqual(defaultLayout(PANELS, look));
      expect(parseLayout(JSON.stringify({}), PANELS, look)).toEqual(defaultLayout(PANELS, look));
    });
  }
  /** What round 65 showed, in each look's own order: the dashboards people have changed most lately. */
  const WAS_65: Record<string, string[]> = {
    classic: ["hero", "nowplaying", "suggestions", "upnext", "recent", "stats", "comingsoon"],
    midnight: ["hero", "leftoff", "suggestions", "kpis", "goal", "rhythm", "achievements", "deal", "recent", "stats", "comingsoon"],
    lamplight: ["hero", "leftoff", "suggestions", "goal", "sessions", "picks", "latest", "recent"],
    handheld: ["hero", "leftoff", "suggestions", "goal", "sessions", "rhythm", "upnext", "recent", "kpis", "comingsoon"],
  };
  const CHOSE_65: Record<string, Record<string, boolean>> = {
    classic: {},
    midnight: { leftoff: true, rhythm: true, kpis: true, achievements: true, deal: true, goal: true, nowplaying: false, upnext: false },
    lamplight: { leftoff: true, goal: true, sessions: true, nowplaying: false, upnext: false, stats: false, comingsoon: false },
    handheld: { leftoff: true, rhythm: true, kpis: true, goal: true, sessions: true, nowplaying: false, stats: false },
  };
  const save65 = (look: (typeof LOOKS)[number], vis: Record<string, boolean> = {}) => {
    const was = WAS_65[look]!;
    const order = [...was, ...defaultLayout(PANELS, look).order.filter((id) => id !== "headline" && !was.includes(id))];
    return JSON.stringify({ order, vis: { ...CHOSE_65[look], ...vis }, size: { recent: "w" }, v: 2 });
  };
  for (const look of LOOKS) {
    it(`keeps a round 65 ${look} dashboard's panels, order and sizes`, () => {
      const l = parseLayout(save65(look), PANELS, look);
      expect(shown(l)).toEqual(WAS_65[look]!.flatMap((id) => (id === "hero" && look === "midnight" ? [id, "headline"] : [id])));
      expect(l.size).toEqual({ recent: "w" });
      // Rows stay as they were too (Classic's didn't change), also after it is saved and read again.
      expect(l.keepRows).toBe(look === "classic" ? undefined : true);
      expect(parseLayout(JSON.stringify({ ...setShown(l, "facts", true), v: LAYOUT_VERSION }), PANELS, look).keepRows).toBe(l.keepRows);
    });
  }
  it("adds Midnight's sentence once: taken off, it stays off", () => {
    const l = parseLayout(save65("midnight"), PANELS, "midnight");
    expect(isVisible(l, "headline")).toBe(true);
    const off = parseLayout(JSON.stringify({ ...setShown(l, "headline", false), v: LAYOUT_VERSION }), PANELS, "midnight");
    expect(isVisible(off, "headline")).toBe(false);
    // Without the hero there was no sentence to keep.
    expect(isVisible(parseLayout(save65("midnight", { hero: false }), PANELS, "midnight"), "headline")).toBe(false);
  });
  it("uses the new rows for a new or reset dashboard", () => {
    for (const look of LOOKS) {
      expect(parseLayout(null, PANELS, look).keepRows).toBeUndefined();
      expect(parseLayout(JSON.stringify({ ...defaultLayout(PANELS, look), v: LAYOUT_VERSION }), PANELS, look).keepRows).toBeUndefined();
    }
  });
  it("still reads an older save that holds only what was switched, without an order", () => {
    const l = parseLayout(JSON.stringify({ vis: { continue: true, facts: false } }));
    expect(isVisible(l, "continue")).toBe(true);
    expect(isVisible(l, "facts")).toBe(false);
    expect(isVisible(l, "scores")).toBe(true);
    expect(isVisible(l, "stats")).toBe(false);
  });
  it("fills nothing in for a layout saved now", () => {
    const l = parseLayout(JSON.stringify({ order: ["hero", "facts"], vis: { facts: true }, v: LAYOUT_VERSION }));
    expect(l.vis).toEqual({ facts: true });
    expect(isVisible(l, "goal")).toBe(false);
    expect(isVisible(l, "stats")).toBe(true);
  });
});

describe("lampSpans", () => {
  const half = (id: string) => ["goal", "recent", "sessions", "latest"].includes(id);
  it("sets Recently finished narrower beside Stats", () => {
    expect(lampSpans(["picks", "recent", "stats"], half)).toEqual({ recent: 5, stats: 7 });
  });
  it("gives a half with nothing beside it the whole row, and leaves pairs alone", () => {
    expect(lampSpans(["goal", "picks", "sessions", "latest", "recent"], half)).toEqual({ goal: 12, recent: 12 });
    expect(lampSpans(["goal", "recent", "stats"], half)).toEqual({});
  });
});

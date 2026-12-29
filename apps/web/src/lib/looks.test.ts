import { describe, expect, it } from "vitest";
import boot from "../../public/boot.js?raw";
import { AUTO_KEY, firstAuto, scheduled, type AutoLook } from "./autoLook.ts";
import { buildLook, colourKey } from "./lookColours.ts";
import { DEFAULT_STYLE, LOOKS, isStyle } from "./looks.ts";
import { ROOM_KEY, buildRoom, CALM_HUE, roomVars } from "./room.ts";


/** Runs public/boot.js against a fake page. */
function run(stored: Record<string, string> = {}, search = "", deviceMore = false, now?: Date) {
  const vars: Record<string, string> = {};
  const data: Record<string, string> = {};
  const root = { dataset: data, style: { setProperty: (k: string, v: string) => (vars[k] = v) }, classList: { add: () => {} } };
  let chrome = "";
  const page = {
    document: { documentElement: root, querySelector: () => ({ setAttribute: (_: string, v: string) => (chrome = v) }) },
    localStorage: { getItem: (k: string) => stored[k] ?? null },
    location: { search },
    matchMedia: (q: string) => ({ matches: deviceMore && q === "(prefers-contrast: more)" }),
    // `new Date()` gives the time asked for.
    Date: now
      ? function () {
          return now;
        }
      : Date,
  };
  new Function(...Object.keys(page), boot)(...Object.values(page));
  return { style: data.style, theme: data.theme, glow: data.glow, accent: data.accent, contrast: data.contrast, chrome, vars };
}

describe("boot.js agrees with looks.ts", () => {
  it("knows exactly the same looks", () => {
    const table = /var LOOKS = (\{.*\});/.exec(boot)![1]!;
    const ids = [...table.matchAll(/(\w+): \[/g)].map((m) => m[1]);
    expect(ids).toEqual(LOOKS.map((l) => l.id));
  });
  it("paints every look and its browser colour, stored or from ?style=", () => {
    for (const look of LOOKS) {
      for (const theme of ["dark", "light"] as const) {
        const a = run({ "gt-style": look.id, "gt-theme": theme });
        expect([a.style, a.chrome]).toEqual([look.id, look.themeColor[theme]]);
        expect(run({ "gt-theme": theme }, `?style=${look.id}`).style).toBe(look.id);
      }
    }
  });
  it("falls back to the default look for nothing or an unknown value", () => {
    expect(run().style).toBe(DEFAULT_STYLE);
    for (const bad of ["neon", "constructor", "__proto__", ""]) {
      expect(run({ "gt-style": bad }).style).toBe(DEFAULT_STYLE);
      expect(run({}, `?style=${bad}`).style).toBe(DEFAULT_STYLE);
      expect(isStyle(bad)).toBe(false);
    }
  });
  it("reads each look's colours from the same key", () => {
    const set = (c: string) => JSON.stringify({ mode: "own", v: { dark: { "--x": c }, light: {} } });
    const all = Object.fromEntries(LOOKS.map((l) => [colourKey(l.id), set(l.id)]));
    for (const look of LOOKS) {
      const a = run({ ...all, "gt-style": look.id });
      expect(a.vars).toEqual({ "--x": look.id });
    }
  });
  it("marks Classic as accented only when an accent is stored", () => {
    expect(run().accent).toBeUndefined();
    expect(run().vars).toEqual({});
    const stored = { [colourKey("classic")]: JSON.stringify({ accent: "#14B8A6", ...buildLook("classic", { accent: "#14B8A6" }) }) };
    const a = run(stored);
    expect(a.accent).toBe("on");
    expect(a.vars).toEqual(buildLook("classic", { accent: "#14B8A6" })!.v!.dark);
    expect(run({ ...stored, "gt-style": "midnight" }).accent).toBeUndefined();
  });
  it("paints Lamplight's cached room unless an own colour is chosen, and sets the glow", () => {
    const room = { [ROOM_KEY]: JSON.stringify(buildRoom({ h: 200, c: 0.12 })), "gt-style": "lamplight" };
    const follow = run(room);
    expect(follow.vars["--room"]).toBe(roomVars({ h: 200, c: 0.12 }, "dark")["--room"]);
    expect(follow.chrome).toBe(follow.vars["--room"]);
    expect(follow.glow).toBe("full");
    const own = run({ ...room, "gt-accent.lamplight": JSON.stringify({ glow: "off" }) });
    expect(own.glow).toBe("off");
    expect(own.vars["--room"]).toBe(follow.vars["--room"]);
    expect(run({ ...room, "gt-accent.lamplight": JSON.stringify({ mode: "own" }) }).vars["--room"]).toBeUndefined();
  });
  it("sets high contrast from the stored choice, or from the device when Automatic", () => {
    expect(run().contrast).toBeUndefined();
    expect(run({}, "", true).contrast).toBe("more");
    expect(run({ "gt-contrast": "high" }).contrast).toBe("more");
    expect(run({ "gt-contrast": "standard" }, "", true).contrast).toBeUndefined();
  });
  it("paints your high-contrast colours when it is on, and leaves the stylesheet's when none are stored", () => {
    const own = JSON.stringify({ v: { dark: { "--x": "usual" }, light: {} }, vh: { dark: { "--x": "high" }, light: {} } });
    const stored = { "gt-style": "midnight", "gt-accent": own };
    expect(run(stored).vars["--x"]).toBe("usual");
    expect(run({ ...stored, "gt-contrast": "high" }).vars["--x"]).toBe("high");
    expect(run({ ...stored, "gt-accent": JSON.stringify({ v: { dark: { "--x": "usual" }, light: {} } }), "gt-contrast": "high" }).vars).toEqual({});
  });
  it("shows what the time of day asks for, as lib/autoLook.ts would", () => {
    const clock = (h: number, m: number) => new Date(2026, 5, 10, h, m);
    const slot = (at: string, style: "classic" | "lamplight", theme: "dark" | "light") => ({ at, style, theme });
    const schedules: AutoLook[] = [
      { on: true, day: slot("08:00", "classic", "light"), evening: slot("18:00", "lamplight", "dark") },
      // Over midnight, and both at once.
      { on: true, day: slot("22:00", "classic", "light"), evening: slot("06:30", "lamplight", "dark") },
      { on: true, day: slot("09:00", "classic", "light"), evening: slot("09:00", "lamplight", "dark") },
      { on: false, day: slot("08:00", "classic", "light"), evening: slot("18:00", "lamplight", "dark") },
      { on: true, day: slot("08:00", "classic", "light"), evening: slot("18:00", "lamplight", "dark"), until: clock(12, 0).getTime() },
    ];
    for (const cfg of schedules) {
      for (const [h, m] of [[0, 0], [6, 29], [6, 30], [7, 59], [8, 0], [9, 0], [11, 59], [12, 0], [17, 59], [18, 0], [23, 0]] as const) {
        const due = scheduled(cfg, clock(h, m));
        const a = run({ [AUTO_KEY]: JSON.stringify(cfg), "gt-style": "midnight", "gt-theme": "dark" }, "", false, clock(h, m));
        expect([cfg, h, m, a.style, a.theme]).toEqual([cfg, h, m, due?.style ?? "midnight", due?.theme ?? "dark"]);
      }
    }
  });
  it("lets ?style= and ?theme= win over the time of day, and survives junk", () => {
    const on = JSON.stringify(firstAuto("handheld"));
    const noon = new Date(2026, 5, 10, 12, 0);
    const a = run({ [AUTO_KEY]: on }, "?style=midnight&theme=dark", false, noon);
    expect([a.style, a.theme]).toEqual(["midnight", "dark"]);
    for (const bad of ["{", "null", "{\"on\":true}", "7"]) expect(run({ [AUTO_KEY]: bad, "gt-style": "midnight" }, "", false, noon).style).toBe("midnight");
  });
  it("lists the calm room as Lamplight's browser colour", () => {
    const l = LOOKS.find((x) => x.id === "lamplight")!;
    expect(l.themeColor).toEqual({ dark: roomVars(CALM_HUE, "dark")["--room"], light: roomVars(CALM_HUE, "light")["--room"] });
  });
});

import { afterEach, expect, it, vi } from "vitest";
import { AUTO_KEY, firstAuto } from "./autoLook.ts";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A page as public/boot.js leaves it at 19:00: the evening's look on <html>, an older one still in storage. */
it("keeps both halves of what is showing when you pick one by hand", async () => {
  vi.useFakeTimers({ now: new Date(2026, 5, 1, 19, 0) });
  const cfg = firstAuto("classic");
  cfg.evening.style = "lamplight";
  const stored = new Map([[AUTO_KEY, JSON.stringify(cfg)], ["gt-style", "classic"], ["gt-theme", "light"]]);
  vi.stubGlobal("localStorage", { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => stored.set(k, v), removeItem: (k: string) => stored.delete(k) });
  const root = { dataset: { style: "lamplight", theme: "dark" } as Record<string, string>, style: { setProperty: () => {}, removeProperty: () => {}, getPropertyValue: () => "" } };
  vi.stubGlobal("document", { documentElement: root, querySelector: () => null, addEventListener: () => {}, activeElement: null });

  const { setTheme } = await import("./theme.ts");
  setTheme("light");

  expect([stored.get("gt-style"), stored.get("gt-theme")]).toEqual(["lamplight", "light"]);
  expect(JSON.parse(stored.get(AUTO_KEY)!).until).toBe(new Date(2026, 5, 2, 8, 0).getTime());
});

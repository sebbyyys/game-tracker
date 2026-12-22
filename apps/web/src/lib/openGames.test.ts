import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { openKey, readOpenIn, setOpenIn } from "./openGames.ts";

const store = new Map<string, string>();
beforeEach(() => {
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
});
afterEach(() => {
  store.clear();
  vi.unstubAllGlobals();
});

test("games open in the middle in Lamplight and Handheld, at the side in Classic and Midnight", () => {
  expect(readOpenIn("lamplight")).toBe("middle");
  expect(readOpenIn("handheld")).toBe("middle");
  expect(readOpenIn("classic")).toBe("side");
  expect(readOpenIn("midnight")).toBe("side");
});

test("each look remembers its own choice", () => {
  setOpenIn("classic", "middle");
  setOpenIn("handheld", "side");
  expect(readOpenIn("classic")).toBe("middle");
  expect(readOpenIn("handheld")).toBe("side");
  expect(readOpenIn("midnight")).toBe("side");
  expect(readOpenIn("lamplight")).toBe("middle");
  expect(store.get(openKey("classic"))).toBe("middle");
});

test("something unreadable in storage falls back to the look's default", () => {
  store.set(openKey("lamplight"), "sideways");
  expect(readOpenIn("lamplight")).toBe("middle");
  vi.stubGlobal("localStorage", {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  });
  expect(readOpenIn("classic")).toBe("side");
  expect(() => setOpenIn("classic", "middle")).not.toThrow();
});

import { describe, expect, it } from "vitest";
import manifest from "../../public/manifest.webmanifest?raw";
import { launchAction } from "./launch.ts";

const shortcuts = (JSON.parse(manifest) as { shortcuts: { name: string; url: string }[] }).shortcuts;
/** A shortcut's address as the installed app opens it, also under a BASE_PATH. */
const opened = (url: string) => new URL(url, "https://example.test/games/manifest.webmanifest");

describe("app icon shortcuts", () => {
  it("knows only the actions it offers", () => {
    expect(launchAction("log")).toBe("log");
    for (const v of [undefined, null, "", "LOG", "delete", 1, ["log"]]) expect(launchAction(v)).toBeUndefined();
  });
  it("has a Log time shortcut that opens straight into Log time, inside the app's folder", () => {
    const url = opened(shortcuts.find((s) => s.name === "Log time")!.url);
    expect(url.pathname).toBe("/games/");
    expect(launchAction(url.searchParams.get("do"))).toBe("log");
  });
  it("keeps Now playing and Pick for tonight", () => {
    expect(shortcuts.map((s) => s.name)).toEqual(["Log time", "Now playing", "Pick for tonight"]);
    expect(opened(shortcuts[1]!.url).pathname).toBe("/games/playing");
    expect(opened(shortcuts[2]!.url).searchParams.get("pick")).toBe("1");
  });
});

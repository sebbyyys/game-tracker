import { describe, expect, it } from "vitest";
import { buildAchievementMenu, buildAreaMenu, buildBulkMenu, buildGameMenu, externalLinks, focusable, type GameInfo, type MenuItem } from "./contextmenu.ts";

const g = (o: Partial<GameInfo> = {}): GameInfo => ({ id: 7, title: "Hades", status: "backlog", owned: true, steamAppId: null, backloggdUrl: null, hltbUrl: null, ...o });
const ids = (m: MenuItem[]) => m.flatMap((i) => (i.kind === "item" ? [i.id] : []));
const find = (m: MenuItem[], id: string) => m.find((i) => i.kind === "item" && i.id === id);

describe("game menu", () => {
  it("backlog: start playing, no pin, no links without data", () => {
    const m = buildGameMenu(g(), { pinned: null });
    expect(ids(m)).toEqual(["open", "edit", "start", "logtime", "timer:start", "move", "lists", "price", "achievements", "copy", "merge", "delete"]);
  });
  it("offers Price paid, except on a wishlist game with no price", () => {
    expect(ids(buildGameMenu(g({ status: "completed" }), { pinned: null }))).toContain("price");
    expect(ids(buildGameMenu(g({ owned: false }), { pinned: null }))).not.toContain("price");
    expect(ids(buildGameMenu(g({ owned: false, priced: true }), { pinned: null }))).toContain("price");
  });
  it("offers Sync from Steam for a Steam game, when the server can", () => {
    expect(ids(buildGameMenu(g({ steamAppId: 10 }), { pinned: null, steam: true }))).toContain("steam-sync");
    expect(ids(buildGameMenu(g({ steamAppId: 10, status: "completed" }), { pinned: null, steam: true }))).toContain("steam-sync");
    expect(ids(buildGameMenu(g(), { pinned: null, steam: true }))).not.toContain("steam-sync");
    expect(ids(buildGameMenu(g({ steamAppId: 10 }), { pinned: null }))).not.toContain("steam-sync");
  });
  it("playing: mark complete and pin; unpin when pinned", () => {
    expect(ids(buildGameMenu(g({ status: "playing" }), { pinned: null }))).toContain("pin");
    expect(ids(buildGameMenu(g({ status: "playing" }), { pinned: 7 }))).toContain("unpin");
    expect(ids(buildGameMenu(g({ status: "playing" }), { pinned: 3 }))).toContain("pin");
    expect(ids(buildGameMenu(g({ status: "playing" }), { pinned: null }))).toContain("complete");
    expect(ids(buildGameMenu(g({ status: "playing" }), { pinned: null }))).toContain("logtime");
    // A backlog game you own takes time too (it gets started); a wishlist or finished one doesn't.
    expect(ids(buildGameMenu(g({ status: "backlog" }), { pinned: null }))).toContain("logtime");
    expect(ids(buildGameMenu(g({ status: "backlog", owned: false }), { pinned: null }))).not.toContain("logtime");
    expect(ids(buildGameMenu(g({ status: "completed" }), { pinned: null }))).not.toContain("logtime");
    // Notes go on the run being played.
    expect(ids(buildGameMenu(g({ status: "playing" }), { pinned: null }))).toContain("note");
    expect(ids(buildGameMenu(g({ status: "completed" }), { pinned: null }))).not.toContain("note");
    expect(ids(buildGameMenu(g({ status: "playing" }), { pinned: null }))).not.toContain("start");
  });
  it("offers a timer for games you can play: start, stop for the running one, disabled while another runs", () => {
    expect((find(buildGameMenu(g({ status: "playing" }), { pinned: null, timer: null }), "timer:start") as { disabled?: boolean }).disabled).toBeFalsy();
    expect((find(buildGameMenu(g({ status: "playing" }), { pinned: null, timer: 99 }), "timer:start") as { disabled?: boolean }).disabled).toBe(true);
    expect(ids(buildGameMenu(g({ status: "playing", id: 5 }), { pinned: null, timer: 5 }))).toContain("timer:stop");
    expect(ids(buildGameMenu(g({ status: "completed" }), { pinned: null }))).not.toContain("timer:start");
  });
  it("playing: shelve and drop the run; not offered on other statuses", () => {
    expect(ids(buildGameMenu(g({ status: "playing" }), { pinned: null }))).toEqual(expect.arrayContaining(["shelve", "drop"]));
    expect(ids(buildGameMenu(g({ status: "backlog" }), { pinned: null }))).not.toContain("drop");
    expect(ids(buildGameMenu(g({ status: "completed" }), { pinned: null }))).not.toContain("shelve");
  });
  it("story finished for games on the go; Continue for 100% for finished games not yet there", () => {
    expect((find(buildGameMenu(g({ status: "playing" }), { pinned: null }), "story") as { label: string }).label).toBe("Story finished…");
    expect((find(buildGameMenu(g({ status: "playing" }), { pinned: null, story: "Edit story time…" }), "story") as { label: string }).label).toBe("Edit story time…");
    expect(ids(buildGameMenu(g({ status: "completed" }), { pinned: null, continue100: true }))).toContain("continue100");
    expect(ids(buildGameMenu(g({ status: "completed" }), { pinned: null, continue100: false }))).not.toContain("continue100");
    expect(ids(buildGameMenu(g({ status: "completed" }), { pinned: null }))).not.toContain("story");
    expect(ids(buildGameMenu(g({ status: "playing" }), { pinned: null, continue100: true }))).not.toContain("continue100");
  });
  it("completed: play again", () => {
    const m = buildGameMenu(g({ status: "completed" }), { pinned: null });
    expect((find(m, "start") as { label: string }).label).toBe("Play again");
    expect(ids(m)).not.toContain("pin");
  });
  it("links only when they exist", () => {
    const m = buildGameMenu(g({ steamAppId: 10, backloggdUrl: "https://backloggd.com/games/x", hltbUrl: "javascript:1" }), { pinned: null });
    expect(ids(m)).toContain("link:steam");
    expect(ids(m)).toContain("link:backloggd");
    expect(ids(m)).not.toContain("link:hltb");
    expect(externalLinks(g({ steamAppId: 10 })).steam).toBe("https://store.steampowered.com/app/10");
  });
  it("move submenu disables the current place", () => {
    const sub = (s: Partial<GameInfo>) => ((find(buildGameMenu(g(s), { pinned: null }), "move") as { children: MenuItem[] }).children);
    expect(focusable(sub({})).map((i) => i.id)).toEqual(["move:wishlist", "move:playing", "move:completed"]);
    expect(focusable(sub({ owned: false })).map((i) => i.id)).toEqual(["move:backlog", "move:playing", "move:completed"]);
    expect(focusable(sub({ status: "playing" })).map((i) => i.id)).toEqual(["move:backlog", "move:completed"]);
    expect(focusable(sub({ status: "completed" })).map((i) => i.id)).toEqual(["move:backlog", "move:playing"]);
  });
  it("delete is last and dangerous", () => {
    const m = buildGameMenu(g(), { pinned: null });
    const last = m[m.length - 1] as { id: string; danger?: boolean };
    expect(last).toMatchObject({ id: "delete", danger: true });
  });
});

describe("other menus", () => {
  it("bulk menu names the count", () => {
    const m = buildBulkMenu(3);
    expect(m[0]).toEqual({ kind: "header", label: "3 games" });
    expect(ids(m)).toContain("bulk:delete");
    expect(find(m, "bulk:lists")).toMatchObject({ label: "Add 3 games to list…" });
  });
  it("games picked on Now playing can go on a list or be copied, nothing else", () => {
    expect(ids(buildBulkMenu(2, { playing: true }))).toEqual(["bulk:lists", "bulk:copy"]);
  });
  it("achievement menu: manual toggles only for hand-added ones", () => {
    expect(ids(buildAchievementMenu({ id: 1, name: "A", target: false, unlocked: false, manual: false }))).toEqual(["ach:target", "ach:copy"]);
    expect(ids(buildAchievementMenu({ id: 1, name: "A", target: true, unlocked: false, manual: true }))).toEqual(["ach:untarget", "ach:unlock", "ach:copy"]);
    expect(ids(buildAchievementMenu({ id: 1, name: "A", target: true, unlocked: true, manual: true }))).toContain("ach:lock");
  });
  it("area menu adds a game", () => {
    expect(ids(buildAreaMenu())).toEqual(["area:add"]);
  });
});

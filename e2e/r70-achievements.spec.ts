/**
 * Round 70, the tidier Achievements page: sections that fold, reordering within a section, the game status filter, lists
 * that aren't loaded, the grid of games and the timeline, in all four looks and at three widths. Makes its own games with
 * made-up achievements through the API and deletes them afterwards. Needs AUTH_MODE=none.
 */
import { expect, test, type Page } from "@playwright/test";
import { pickOption } from "./select-helpers.ts";

test.use({ viewport: { width: 1440, height: 900 } });

const HEADERS = { "x-gt-client": "1" };
const STAMP = Date.now() % 100_000;
/** In every title of this spec's games, so a search leaves only them. */
const MINE = `Zz70-${STAMP}`;
const LOOKS = ["classic", "midnight", "lamplight", "handheld"] as const;
const VIEWS = ["game", "grid", "timeline"] as const;

const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
const lastYear = `${new Date().getFullYear() - 1}-03-15`;

interface Made { id: number; title: string }
let games: Record<"playA" | "playB" | "done" | "started" | "started2" | "none", Made>;
let made: number[] = [];
let errors: string[] = [];

async function game(page: Page, name: string, status: string, rows: [name: string, unlockedOn: string | null, rarity?: number][]): Promise<Made> {
  const title = `${MINE} ${name}`;
  const res = await page.request.post("api/games", { headers: HEADERS, data: { title, status, platform: "PC", owned: true } });
  expect(res.ok(), `add game: ${res.status()}`).toBeTruthy();
  const id = ((await res.json()) as { result: { id: number } }).result.id;
  made.push(id);
  for (const [n, on, rarity] of rows) {
    const r = await page.request.post("api/achievements", { headers: HEADERS, data: { gameId: id, name: `${n} ${id}`, type: "Base", status: on ? "Unlocked" : "Locked", unlockedOn: on, rarityPct: rarity ?? 40 } });
    expect(r.ok(), `add achievement: ${r.status()}`).toBeTruthy();
  }
  return { id, title };
}

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  games = {
    playA: await game(page, "Playing Alder", "playing", [...[1, 2, 3, 4, 5].map((n): [string, string] => [`Run ${n}`, day(1)]), ["Gem", day(1), 1.5], ["Still shut", null]]),
    playB: await game(page, "Playing Birch", "playing", [["Old one", day(150)], ["Shut", null]]),
    done: await game(page, "Done Cedar", "completed", [["First", lastYear], ["Last", lastYear]]),
    started: await game(page, "Started Elm", "backlog", [["Began", day(30)], ["Rest", null]]),
    started2: await game(page, "Started Fir", "backlog", [["Began too", day(31)], ["Rest too", null]]),
    none: await game(page, "Untouched Gum", "backlog", [["Not yet", null]]),
  };
});

test.afterEach(async ({ page }) => {
  for (const id of made.splice(0)) await page.request.delete(`api/games/${id}`, { headers: HEADERS });
  expect(errors).toEqual([]);
});

/** Open All games with nothing remembered but what is given (once: a reload keeps what the page stored since). */
async function open(page: Page, store: Record<string, string> = {}) {
  await page.addInitScript((more) => {
    if (sessionStorage.getItem("r70")) return;
    sessionStorage.setItem("r70", "1");
    localStorage.clear();
    for (const [k, v] of Object.entries(more)) localStorage.setItem(k, v);
  }, { "gt.achievements.view": '"game"', ...store });
  await page.goto("achievements?tab=all");
  await expect(page.getByRole("group", { name: "View" })).toBeVisible();
}

const search = (page: Page, q = MINE) => page.getByRole("searchbox", { name: "Search achievements" }).fill(q);
const section = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const heading = (page: Page, name: string) => page.getByRole("button", { name: new RegExp(`^${name} [\\d,]+ games?$`) });
const view = (page: Page, name: string) => page.getByRole("group", { name: "View" }).getByRole("button", { name: `${name} view` }).click();
const titles = (page: Page, name: string) => section(page, name).locator(".ach-group .ach-gtl .rowlink").allTextContents();
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("games are in sections; Not started is folded; folding is remembered and a search opens it", async ({ page }) => {
  await open(page);
  const names = await page.locator(".ach-sec").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
  expect(names).toEqual(["Playing", "Completed", "Backlog, started", "Not started"]);
  await expect(heading(page, "Playing")).toHaveAttribute("aria-expanded", "true");
  await expect(heading(page, "Not started")).toHaveAttribute("aria-expanded", "false");
  await expect(section(page, "Not started").locator(".ach-group")).toHaveCount(0);
  await expect(section(page, "Playing")).toContainText(games.playA.title);
  await expect(section(page, "Completed")).toContainText(games.done.title);
  await expect(section(page, "Backlog, started")).toContainText(games.started.title);

  await heading(page, "Completed").click();
  await expect(heading(page, "Completed")).toHaveAttribute("aria-expanded", "false");
  await expect(section(page, "Completed").locator(".ach-group")).toHaveCount(0);
  await page.reload();
  await expect(heading(page, "Completed")).toHaveAttribute("aria-expanded", "false");

  // A search opens the folded sections it matches in, for as long as it lasts.
  await search(page);
  await expect(heading(page, "Not started")).toHaveAttribute("aria-expanded", "true");
  await expect(section(page, "Not started")).toContainText(games.none.title);
  await expect(section(page, "Completed")).toContainText(games.done.title);
  await search(page, "");
  await expect(heading(page, "Completed")).toHaveAttribute("aria-expanded", "false");
  await expect(heading(page, "Not started")).toHaveAttribute("aria-expanded", "false");

  // One section needs no heading, unless it is Not started.
  await search(page, games.playA.title);
  await expect(page.locator(".ach-sec")).toHaveCount(1);
  await expect(page.locator(".ach-sec-h")).toHaveCount(0);
  await search(page, games.none.title);
  await expect(heading(page, "Not started")).toBeVisible();
});

test("arrow keys and dragging move a game within its own section only", async ({ page }) => {
  await open(page);
  await search(page);
  await expect(page.locator(".ach-grip")).toHaveCount(4); // two each in Playing and Backlog, started; lone games have none
  const playing = await titles(page, "Playing");
  const before = await titles(page, "Backlog, started");

  const grip = section(page, "Backlog, started").locator(".ach-grip").first();
  await grip.focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator(".sr-only[role=status]")).toContainText(`Moved ${before[0]} to position 2 of 2.`);
  await expect.poll(() => titles(page, "Backlog, started")).toEqual([before[1], before[0]]);
  await page.keyboard.press("ArrowDown"); // already last in its section
  await expect.poll(() => titles(page, "Backlog, started")).toEqual([before[1], before[0]]);
  expect(await titles(page, "Playing")).toEqual(playing);
  await page.reload();
  await search(page);
  await expect.poll(() => titles(page, "Backlog, started")).toEqual([before[1], before[0]]);

  // Drag the first playing game down into Completed: it stays in Playing, last there (the cards sit side by side).
  await page.getByRole("button", { name: "Collapse all" }).click();
  await page.waitForTimeout(400);
  const from = (await section(page, "Playing").locator(".ach-grip").first().boundingBox())!;
  const second = (await section(page, "Playing").locator(".ach-group").nth(1).boundingBox())!;
  const to = (await section(page, "Completed").locator(".ach-group").first().boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(second.x + second.width / 2, to.y + to.height - 4, { steps: 10 });
  await page.mouse.up();
  await expect.poll(() => titles(page, "Playing")).toEqual([playing[1], playing[0]]);
  expect(await titles(page, "Completed")).toEqual([games.done.title]);
});

test("the game status filter works in every view and can be removed", async ({ page }) => {
  const rows = (await (await page.request.get(`api/achievements?gameId=${games.started.id}`)).json()) as { id: number }[];
  expect((await page.request.patch(`api/achievements/${rows[1]!.id}`, { headers: HEADERS, data: { target: true } })).ok()).toBeTruthy();
  await open(page);
  await search(page);
  const status = page.getByRole("combobox", { name: "Filter by game status" });
  await pickOption(page, status, /^Playing\s*2$/); // the count is of games
  await expect(page.getByRole("button", { name: "Remove filter Playing" })).toBeVisible();
  await expect(page.locator(".ach-group")).toHaveCount(2);

  await view(page, "Grid");
  await expect(page.locator(".ach-card")).toHaveCount(2);
  await view(page, "Timeline");
  await expect(page.locator(".ach-tl-block").first()).toBeVisible();
  const ids = await page.locator(".ach-tl-block").evaluateAll((els) => els.map((e) => Number(e.getAttribute("data-game-id"))));
  expect(new Set(ids)).toEqual(new Set([games.playA.id, games.playB.id]));
  await view(page, "Hunting");
  await expect(page.locator(".tg-hgroup", { hasText: games.started.title })).toHaveCount(0);
  await pickOption(page, status, /^Backlog/);
  await expect(page.locator(".tg-hgroup", { hasText: games.started.title })).toBeVisible();

  // Remembered with the other filters; its chip and Clear filters take it off.
  await page.reload();
  await expect(page.getByRole("button", { name: "Remove filter Backlog" })).toBeVisible();
  await page.getByRole("button", { name: "Remove filter Backlog" }).click();
  await expect(page.getByRole("button", { name: /^Remove filter/ })).toHaveCount(0);
  await pickOption(page, status, /^Completed/);
  await page.getByLabel("Active filters").getByRole("button", { name: "Clear filters" }).click();
  await expect(status).toContainText("Any status");
});

test("a Steam game whose list was never read doesn't look complete", async ({ page }) => {
  const unread = await game(page, "Unread Holly", "completed", [["Seen", day(3)], ["Seen too", day(4)]]);
  // No Steam here: make the app see the game as linked and never read.
  await page.route((url) => url.pathname.endsWith("/api/games"), async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const res = await route.fetch();
    const list = (await res.json()) as { id: number; steamAppId: number | null; achievementsSyncedAt: string | null }[];
    await route.fulfill({ response: res, json: list.map((g) => (g.id === unread.id ? { ...g, steamAppId: 999_999, achievementsSyncedAt: null } : g)) });
  });
  await open(page);
  await expect(page.locator(".page-head")).toContainText("locked achievements aren't loaded yet");
  await search(page, unread.title);
  const group = page.locator(".ach-group");
  await expect(group).toContainText("2 unlocked");
  await expect(group).toContainText("Locked ones not loaded yet");
  await expect(group).not.toContainText("of 2");
  await expect(group.getByRole("progressbar")).toHaveCount(0);
  await expect(group.getByRole("img", { name: "Complete" })).toHaveCount(0);
  await expect(group.getByRole("button", { name: "Sync achievements" })).toBeVisible();

  await view(page, "Grid");
  const card = page.locator(".ach-card");
  await expect(card).toContainText("Locked ones not loaded yet");
  await expect(card).not.toContainText("All done");
  await expect(card.locator(".ach-bar")).toHaveCount(0);
  await view(page, "Timeline");
  await expect(page.locator(".ach-tl-item")).toHaveCount(2);
  await expect(page.locator(".ach-tl-mile")).toHaveCount(0);

  await view(page, "Grid");
  await card.getByRole("button", { name: unread.title, exact: true }).click();
  await expect(page.getByTestId("one-progress")).toHaveText("2 unlocked. Locked ones not loaded yet");
  await expect(page.locator(".ao-prog")).toHaveCount(0);
  await page.getByRole("button", { name: "Switch game" }).click();
  const dialog = page.getByRole("dialog", { name: "Switch game" });
  await expect(dialog.getByRole("option", { name: new RegExp(`${unread.title}.*2 unlocked`) })).toBeVisible();
  // The dialog has the same sections, and search still narrows it.
  await dialog.getByRole("searchbox").fill(MINE);
  await expect(dialog.getByRole("group")).toHaveCount(4);
  await expect(dialog.getByRole("group", { name: "Not started" }).getByRole("option")).toHaveCount(1);
  await dialog.getByRole("searchbox").fill(games.playB.title);
  await dialog.getByRole("option").getByRole("button").click();
  await expect(page.getByTestId("one-game")).toContainText(games.playB.title);
});

test("the grid is one card a game; a card opens One game and the small button the game", async ({ page }) => {
  await open(page);
  await view(page, "Grid");
  await search(page);
  await expect(page.locator(".ach-card")).toHaveCount(6);
  const done = page.locator(".ach-card", { hasText: games.done.title });
  await expect(done).toContainText("2 of 2");
  await expect(done).toContainText("All done");
  const a = page.locator(".ach-card", { hasText: games.playA.title });
  await expect(a).toContainText("6 of 7");
  await expect(a).toContainText("86%");
  await expect(a).toContainText("1 rare");
  await expect(a.locator(".ach-card-icons li")).toHaveCount(5);
  // Filters about single achievements are hidden and don't count here.
  await expect(page.getByRole("group", { name: "Show achievements" })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Filter by rarity" })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Sort games by" })).toBeVisible();
  await search(page, `Old one ${games.playB.id}`); // an achievement's name finds its game
  await expect(page.locator(".ach-card")).toHaveCount(1);
  await search(page);

  const own = a.getByRole("button", { name: `Open game: ${games.playA.title}` });
  expect((await own.boundingBox())!.y - (await a.boundingBox())!.y, "on the cover's top corner").toBeLessThan(40);
  await own.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // The whole card is the way into One game.
  await done.click({ position: { x: 30, y: 80 } }); // on the cover: the title button covers the card
  await expect(page.getByRole("tab", { name: "One game" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("one-game")).toContainText(games.done.title);
  await expect(page.getByRole("tab", { name: "One game" })).toBeFocused();
});

test("the timeline folds long days, marks months, years, quiet stretches and finished games, and jumps to a year", async ({ page }) => {
  await open(page);
  await view(page, "Timeline");
  await search(page);
  const block = page.locator(`.ach-tl-block[data-game-id="${games.playA.id}"]`);
  await expect(block).toContainText("6 unlocked");
  await expect(block.locator(".ach-tl-item")).toHaveCount(4);
  await expect(block.locator(".ach-tl-item").first()).toContainText("Gem"); // rarest first
  await expect(block.locator(".ach-tl-item").first().getByRole("img", { name: "Rare" })).toBeVisible();
  await block.getByRole("button", { name: "Show 2 more" }).click();
  await expect(block.locator(".ach-tl-item")).toHaveCount(6);
  await expect(block.getByRole("button", { name: "Show fewer" })).toHaveAttribute("aria-expanded", "true");

  await expect(page.locator(".ach-tl-month").first()).toBeVisible();
  await expect(page.locator(".ach-tl-gap").first()).toContainText("Nothing unlocked for");
  await expect(page.locator(`.ach-tl-block[data-game-id="${games.done.id}"]`)).toContainText("All 2 achievements");
  await expect(page.locator(`.ach-tl-block[data-game-id="${games.playB.id}"]`)).not.toContainText("All ");

  const year = lastYear.slice(0, 4);
  await page.getByRole("group", { name: "Jump to a year" }).getByRole("button", { name: year }).click();
  const mark = page.getByRole("heading", { name: year, level: 2 });
  await expect(mark).toBeFocused();
  await expect(mark).toBeInViewport();

  // x selects, as in the list; the bar offers the delete.
  await block.locator(".ach-tl-item .ach-name").first().focus();
  await page.keyboard.press("x");
  await expect(page.getByRole("region", { name: "Selected rows" })).toContainText("1 selected");
});

test("2000 unlocked rows are drawn in steps", async ({ page }) => {
  await page.route((url) => url.pathname.endsWith("/api/achievements"), async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const rows = Array.from({ length: 2000 }, (_, i) => ({ id: 1_000_000 + i, gameId: games.playA.id, name: `Many ${i}`, description: null, type: "Base", status: "Unlocked", unlockedOn: day(Math.floor(i / 3)), rarityPct: 30, notes: null, steamApiName: null, hidden: false, target: false, targetedAt: null, hasIcon: false }));
    await route.fulfill({ json: rows });
  });
  await open(page);
  await view(page, "Timeline");
  const items = page.locator(".ach-tl-item");
  await expect(items.first()).toBeVisible();
  const first = await items.count();
  expect(first).toBeLessThan(200);
  await page.locator(".ach-tl-older").scrollIntoViewIfNeeded();
  await expect.poll(() => items.count()).toBeGreaterThan(first);
});

test("Sync all says more games are being read, and the page looks again until they are in", async ({ page }) => {
  await page.clock.install();
  const waiting = await game(page, "Waiting Ivy", "completed", [["Seen", day(3)]]);
  let read = false;
  let lists = 0;
  // Only this game is linked to Steam, so it is the only one there can be anything left to read for.
  await page.route((url) => url.pathname.endsWith("/api/games"), async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    lists++;
    const res = await route.fetch();
    const list = (await res.json()) as { id: number; steamAppId: number | null; achievementsSyncedAt: string | null }[];
    await route.fulfill({ response: res, json: list.map((g) => (g.id === waiting.id ? { ...g, steamAppId: 999_999, achievementsSyncedAt: read ? new Date().toISOString() : null } : { ...g, steamAppId: null })) });
  });
  await page.route("**/api/achievements/sync/status", (r) => r.fulfill({ json: { configured: true, enabled: true, running: false, lastRunAt: null, lastRun: null, nextRunAt: null, tracked: 1 } }));
  await page.route("**/api/achievements/sync", (r) => r.fulfill({ json: { at: new Date().toISOString(), games: 0, added: 0, unlocked: 0, unlockedRare: 0, firstRead: false, skipped: 0, stoppedBecause: null, queued: 12 } }));
  await open(page);
  await search(page, waiting.title);
  await expect(page.locator(".ach-group")).toContainText("Locked ones not loaded yet");
  await page.getByRole("button", { name: "Sync all" }).click();
  await expect(page.getByText("Reading 12 more games. Their full lists show up here in a few minutes.").first()).toBeVisible();
  await expect(page.getByText("Everything is up to date.")).toHaveCount(0);

  await page.waitForTimeout(500);
  const before = lists;
  await page.clock.runFor(31_000);
  await expect.poll(() => lists).toBeGreaterThan(before);
  read = true;
  await page.clock.runFor(31_000);
  await expect(page.locator(".ach-group")).toContainText("1 of 1 unlocked");
  // Nothing left: it stops looking.
  await page.waitForTimeout(500);
  const after = lists;
  await page.clock.runFor(120_000);
  await page.waitForTimeout(500);
  expect(lists).toBe(after);
});

for (const look of LOOKS) {
  test(`${look}: the three views fit at 1440, 390 and 320 wide`, async ({ page }) => {
    await open(page, { "gt-style": look });
    for (const [width, height] of [[1440, 900], [390, 844], [320, 700]] as const) {
      await page.setViewportSize({ width, height });
      for (const v of VIEWS) {
        await view(page, v === "game" ? "By game" : v === "grid" ? "Grid" : "Timeline");
        await expect(page.locator(v === "game" ? ".ach-group" : v === "grid" ? ".ach-card" : ".ach-tl-block").first()).toBeVisible();
        expect(await sideways(page), `${look} ${v} ${width}`).toBeLessThanOrEqual(0);
      }
    }
  });
}

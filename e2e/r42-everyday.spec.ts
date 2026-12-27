/**
 * Round 42a: search with "View all" and "Did you mean", a count on every filter choice, one "Clear filters" on every
 * emptied list, and undo messages that name the value. Makes its own games and removes them. SHOTS=<folder> saves pictures.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { openFilters } from "./backlog-helpers.ts";

test.use({ serviceWorkers: "block", viewport: { width: 1280, height: 900 } });

const H = { "x-gt-client": "e2e" };
const LOOKS = ["classic", "midnight", "lamplight", "handheld"] as const;
let made: number[] = [];

test.beforeEach(async ({ page }) => {
  await page.goto("./");
  await page.evaluate(() => localStorage.setItem("gt-style", "classic"));
});

test.afterEach(async ({ page }) => {
  for (const id of made.splice(0)) await page.request.delete(`api/games/${id}`, { headers: H });
});

async function post(page: Page, path: string, data: object) {
  const res = await page.request.post(path, { headers: H, data });
  expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
  return res.json();
}

async function add(page: Page, title: string, data: object = {}): Promise<number> {
  const id = (await post(page, "api/games", { title, ...data })).result.id as number;
  made.push(id);
  return id;
}

async function shot(page: Page, name: string) {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, animations: "disabled" });
}

const palette = (page: Page) => page.getByRole("dialog", { name: "Search" });
const box = (page: Page) => palette(page).getByRole("combobox", { name: "Search" });
const results = (page: Page) => page.getByRole("listbox", { name: "Results" });
/** Open the search box once the app is up to hear the keys. */
async function openSearch(page: Page) {
  await expect(page.locator("main h1, main h2").first()).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(box(page)).toBeVisible();
}
const nothing = (page: Page) => page.getByText("Nothing matches these filters.");
const clear = (page: Page) => page.locator(".nomatch").getByRole("button", { name: "Clear filters" });
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Down the results until `target` is the selected row. */
async function arrowTo(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  for (let i = 0; i < 40 && (await target.getAttribute("aria-selected")) !== "true"; i++) await box(page).press("ArrowDown");
  await expect(target).toHaveAttribute("aria-selected", "true");
}

test("search shows six a group, View all shows the rest and Back returns, all by keyboard", async ({ page }) => {
  for (let i = 1; i <= 8; i++) await add(page, `Zz r42 Quartz ${i}`);
  await add(page, "Old Zz r42 Quartz");
  await page.goto("./");
  await openSearch(page);
  await box(page).fill("zz r42 quartz");
  const games = results(page).getByRole("option", { name: /Zz r42 Quartz( \d)?/ });
  await expect(results(page).getByRole("option", { name: /Zz r42 Quartz \d/ })).toHaveCount(6);
  const all = results(page).getByRole("option", { name: "View all 9 games" });
  await shot(page, "search-grouped");
  await arrowTo(page, all);
  await box(page).press("Enter");
  await expect(palette(page)).toBeVisible();
  await expect(results(page).getByRole("option").first()).toHaveAccessibleName(/Back to all results/);
  await expect(games).toHaveCount(9);
  // Titles that start with the text come before the one that only contains it.
  await expect(results(page).getByRole("option").last()).toContainText("Old Zz r42 Quartz");
  await shot(page, "search-view-all");
  await box(page).press("ArrowUp");
  await expect(results(page).getByRole("option", { name: /Back to all results/ })).toHaveAttribute("aria-selected", "true");
  await box(page).press("Enter");
  await expect(all).toHaveAttribute("aria-selected", "true");
  // Typing goes back to every group.
  await box(page).press("Enter");
  await box(page).fill("zz r42 quartz ");
  await expect(results(page).getByRole("option", { name: /Back to all results/ })).toHaveCount(0);
  await box(page).press("Escape");
  await expect(palette(page)).toBeHidden();
});

test("search counts every achievement, not only the first eight", async ({ page }) => {
  const id = await add(page, "Zz r42 Gemgame");
  for (let i = 1; i <= 12; i++) await post(page, "api/achievements", { gameId: id, name: `Zz r42 gem ${i}` });
  await page.goto("./");
  await openSearch(page);
  await box(page).fill("zz r42 gem");
  const gems = results(page).getByRole("option", { name: /Zz r42 gem \d+/ });
  await expect(gems).toHaveCount(6);
  await results(page).getByRole("option", { name: "View all 12 achievements" }).click();
  await expect(gems).toHaveCount(12);
});

test("search suggests a close title when nothing matches, and offers to add it", async ({ page }) => {
  await add(page, "Zz Quillfire");
  await page.goto("./");
  await openSearch(page);
  await box(page).fill("quilfre");
  await expect(results(page).getByText("No matches for “quilfre”.")).toBeVisible();
  await expect(results(page).getByText("Did you mean")).toBeVisible();
  await expect(results(page).getByRole("option", { name: /Add “quilfre” as a new game/ })).toBeVisible();
  await shot(page, "search-did-you-mean");
  await arrowTo(page, results(page).getByRole("option", { name: /Zz Quillfire/ }));
  await box(page).press("Enter");
  await expect(page.getByRole("heading", { level: 2, name: "Zz Quillfire" })).toBeVisible();
});

const count = (page: Page, group: string, name: string) => page.getByRole("group", { name: group, exact: true }).getByRole("button", { name: new RegExp(`^${name}\\s*\\d`) });
const own = (page: Page, name: string) => count(page, "Show owned or wishlist games", name);
const menu = (page: Page, name: string) => page.getByRole("dialog", { name: `Filter ${name}` }).or(page.getByRole("menu", { name: `Filter ${name}` }));
// An icon may put letters in front of a platform's name, so only the end of the row is matched.
const option = (within: Locator, name: string) => within.locator("label.opt").filter({ hasText: new RegExp(`${name}\\s*\\d+\\s*$`) });

/** Tick one value in a column's header filter. */
async function columnFilter(page: Page, column: string, value: string) {
  await page.getByRole("button", { name: `Filter ${column}`, exact: true }).click();
  await option(menu(page, column), value).getByRole("checkbox").check();
  await menu(page, column).getByRole("button", { name: "Done" }).click();
}

async function countGames(page: Page) {
  await add(page, "Zz r42 Count A", { priority: "High", platform: "PC" });
  await add(page, "Zz r42 Count B", { priority: "High", platform: "Switch" });
  await add(page, "Zz r42 Count C", { priority: "Low", platform: "PC" });
  await add(page, "Zz r42 Count W", { priority: "High", platform: "PC", owned: false });
  await add(page, "Zz r42 Other", { priority: "Medium", platform: "PC" });
}

test("backlog choices count with the other filters, and Clear filters drops them all", async ({ page }) => {
  // The Priority column (and so its header filter) is off until you turn it on.
  await page.addInitScript(() => {
    localStorage.setItem("gt.backlog.columns", JSON.stringify({ hidden: [], order: [] }));
    localStorage.setItem("gt.backlog.columns.next", "1");
  });
  await countGames(page);
  await page.goto("backlog");
  const search = page.getByRole("searchbox", { name: "Search backlog titles" });
  await search.fill("Zz r42 Count");
  // Games (Owned or All) and Kind sit in the filters panel, which stays open while the columns are filtered.
  await openFilters(page);
  await expect(own(page, "Owned")).toHaveText(/Owned\s*3/);
  await expect(own(page, "All")).toHaveText(/All\s*4/);

  await columnFilter(page, "Priority", "High");
  await expect(own(page, "Owned")).toHaveText(/Owned\s*2/);
  await expect(own(page, "All")).toHaveText(/All\s*3/);
  await expect(count(page, "Show finishable or ongoing games", "Finishable")).toHaveText(/Finishable\s*2/);
  await expect(count(page, "Show finishable or ongoing games", "Ongoing")).toHaveText(/Ongoing\s*0/);
  await expect(count(page, "Show finishable or ongoing games", "Ongoing")).toHaveClass(/is-zero/);

  // A column's own choice doesn't change its counts, the others do; a choice with nothing stays, quietly.
  await page.getByRole("button", { name: "Filter Priority", exact: true }).click();
  await expect(option(menu(page, "Priority"), "High").locator(".ct2")).toHaveText("2");
  await expect(option(menu(page, "Priority"), "Low").locator(".ct2")).toHaveText("1");
  await expect(option(menu(page, "Priority"), "Medium").locator(".ct2")).toHaveText("0");
  await expect(option(menu(page, "Priority"), "Medium")).toHaveClass(/is-zero/);
  await shot(page, "backlog-counts");
  await menu(page, "Priority").getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Filter Platform", exact: true }).click();
  await expect(option(menu(page, "Platform"), "PC").locator(".ct2")).toHaveText("1");
  await expect(option(menu(page, "Platform"), "Switch").locator(".ct2")).toHaveText("1");
  await menu(page, "Platform").getByRole("button", { name: "Done" }).click();

  // Switch and Low leaves nothing.
  await columnFilter(page, "Platform", "Switch");
  await page.getByRole("button", { name: "Filter Priority", exact: true }).click();
  await option(menu(page, "Priority"), "High").getByRole("checkbox").uncheck();
  await option(menu(page, "Priority"), "Low").getByRole("checkbox").check();
  await menu(page, "Priority").getByRole("button", { name: "Done" }).click();
  await expect(nothing(page)).toBeVisible();
  await shot(page, "backlog-nothing");
  await clear(page).click();
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await expect(page.locator(".funnel.on")).toHaveCount(0);
  await expect(page.locator(".fchip")).toHaveCount(0);
  await expect(nothing(page)).toHaveCount(0);
});

test("wishlist chips count with the column filters, and Clear filters drops chip and column", async ({ page }) => {
  await add(page, "Zz r42 Wish A", { owned: false, releaseYear: 1995, platform: "Zz r42 Box" });
  await add(page, "Zz r42 Wish B", { owned: false, releaseYear: 2005, platform: "PC" });
  await page.goto("wishlist");
  const chips = page.getByRole("group", { name: "Filter by decade" });
  await columnFilter(page, "Platform", "Zz r42 Box");
  await expect(chips.getByRole("button", { name: /^All/ })).toHaveText(/All\s*1/);
  await expect(chips.getByRole("button", { name: /^1990s/ })).toHaveText(/1990s\s*1/);
  await expect(chips.getByRole("button", { name: /^2000s/ })).toHaveText(/2000s\s*0/);
  await expect(chips.getByRole("button", { name: /^2000s/ })).toHaveClass(/is-zero/);
  await chips.getByRole("button", { name: /^2000s/ }).click();
  await expect(nothing(page)).toBeVisible();
  await shot(page, "wishlist-nothing");
  await clear(page).click();
  await expect(nothing(page)).toHaveCount(0);
  await expect(chips.getByRole("button", { name: /^All/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".funnel.on")).toHaveCount(0);
  await expect(page.getByRole("region", { name: /^Wishlist table/ })).toBeFocused();
});

test("completed years count with the search, and Clear filters shows every year", async ({ page }) => {
  const id = await add(page, "Zz r42 Done");
  const done = await post(page, `api/games/${id}/complete`, { score: 8 });
  expect(done.result).toBeTruthy();
  const year = String(new Date().getFullYear());
  await page.goto("completed");
  const search = page.getByRole("searchbox", { name: "Search completed titles" });
  await search.fill("Zz r42 Done");
  await expect(count(page, "Year", year)).toHaveText(new RegExp(`${year}\\s*1`));
  await expect(count(page, "Year", "All")).toHaveText(/All\s*1/);
  await shot(page, "completed-counts");
  await search.fill("zzznothing");
  await expect(count(page, "Year", "All")).toHaveText(/All\s*0/);
  await expect(nothing(page)).toBeVisible();
  await shot(page, "completed-nothing");
  await clear(page).click();
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await expect(count(page, "Year", "All")).toHaveAttribute("aria-pressed", "true");
});

test("achievements and the activity log say the same and clear the same way", async ({ page }) => {
  const id = await add(page, "Zz r42 Trophies");
  await post(page, "api/achievements", { gameId: id, name: "Zz r42 medal one", status: "Unlocked" });
  await post(page, "api/achievements", { gameId: id, name: "Zz r42 medal two" });
  await page.evaluate(() => {
    localStorage.setItem("gt.achievements.view", JSON.stringify("game"));
    localStorage.removeItem("gt.achievements.filters");
  });
  await page.goto("achievements?tab=all");
  const search = page.getByRole("searchbox", { name: "Search achievements" });
  await search.fill("Zz r42 medal");
  const show = (name: string) => count(page, "Show achievements", name);
  await expect(show("All")).toHaveText(/All\s*2/);
  await expect(show("Unlocked")).toHaveText(/Unlocked\s*1/);
  await show("Locked").click();
  await expect(show("All")).toHaveText(/All\s*2/);
  await page.getByRole("combobox", { name: /rarity/i }).click();
  await shot(page, "achievements-counts");
  await page.keyboard.press("Escape");
  await search.fill("zzznothing");
  await expect(show("All")).toHaveText(/All\s*0/);
  await expect(nothing(page)).toBeVisible();
  await clear(page).click();
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await expect(show("All")).toHaveAttribute("aria-pressed", "true");

  // One game's own list.
  await page.goto(`achievements?tab=one&gameId=${id}`);
  const one = page.getByRole("searchbox", { name: "Search achievements" });
  await one.fill("medal one");
  await expect(count(page, "Show", "All")).toHaveText(/All\s*1/);
  await expect(count(page, "Show", "Locked")).toHaveText(/Locked\s*0/);
  await count(page, "Show", "Locked").click();
  await expect(nothing(page)).toBeVisible();
  await shot(page, "achievements-one-nothing");
  await clear(page).click();
  await expect(one).toHaveValue("");
  await expect(one).toBeFocused();
  await expect(count(page, "Show", "All")).toHaveAttribute("aria-pressed", "true");

  await page.goto("activity");
  const q = page.getByRole("searchbox", { name: "Search" });
  await q.fill("zzznothing");
  await expect(nothing(page)).toBeVisible();
  await clear(page).click();
  await expect(q).toHaveValue("");
  await expect(q).toBeFocused();
  await expect(nothing(page)).toHaveCount(0);
});

test("a change says which value changed, and Undo says what is back", async ({ page }) => {
  await add(page, "Zz r42 Undo", { priority: "Low" });
  await page.goto("backlog");
  await page.getByRole("searchbox", { name: "Search backlog titles" }).fill("Zz r42 Undo");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page.locator("tbody .prio").click();
  await page.getByRole("menuitemradio", { name: /^High/ }).or(page.getByRole("menuitem", { name: /^High/ })).click();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByText("Undone. The priority of Zz r42 Undo is Low again.")).toBeVisible();
  await shot(page, "undo-toast");
  await page.goto("activity");
  await expect(page.getByText("Changed the priority of Zz r42 Undo from Low to High").first()).toBeVisible();
});

for (const look of LOOKS) {
  test(`${look}: View all and an emptied list hold their layout`, async ({ page }) => {
    for (let i = 1; i <= 8; i++) await add(page, `Zz r42 Quartz ${i}`, { priority: "High" });
    await page.evaluate((l) => localStorage.setItem("gt-style", l), look);
    await page.goto("backlog");
    await expect(page.locator("html")).toHaveAttribute("data-style", look);
    const search = page.getByRole("searchbox", { name: "Search backlog titles" });
    await search.fill("zzznothing");
    await expect(nothing(page)).toBeVisible();
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await shot(page, `${look}-backlog-nothing`);
    await clear(page).click();
    await expect(nothing(page)).toHaveCount(0);
    await openSearch(page);
    await box(page).fill("zz r42 quartz");
    await expect(results(page).getByRole("option", { name: "View all 8 games" })).toBeVisible();
    await shot(page, `${look}-search`);
  });
}

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  const tall = async (target: Locator) => expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);

  for (const look of ["classic", "handheld"] as const) {
    test(`${look}: 44px rows and buttons, and nothing scrolls sideways`, async ({ page }) => {
      await countGames(page);
      for (let i = 1; i <= 8; i++) await add(page, `Zz r42 Quartz ${i}`);
      const done = await add(page, "Zz r42 Done");
      await post(page, `api/games/${done}/complete`, { score: 8 });
      await post(page, "api/achievements", { gameId: done, name: "Zz r42 medal one" });
      await page.evaluate((l) => localStorage.setItem("gt-style", l), look);
      await page.goto("backlog");

      await page.getByRole("button", { name: "Search", exact: true }).first().click();
      await box(page).fill("zz r42 quartz");
      const all = results(page).getByRole("option", { name: "View all 8 games" });
      await tall(all);
      await shot(page, `phone-${look}-search`);
      await all.click();
      await tall(results(page).getByRole("option", { name: /Back to all results/ }));
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      await palette(page).getByRole("button", { name: "Close" }).click();

      // The search is in the bar above the list; the sheet's counts follow it.
      const search = page.getByRole("searchbox", { name: "Search backlog titles" });
      await search.fill("Zz r42 Count");
      await page.getByRole("button", { name: /^Filters/ }).click();
      const sheet = page.getByRole("dialog", { name: "Filters" });
      await expect(sheet.getByRole("button", { name: /^Owned/ })).toHaveText(/Owned\s*3/);
      await shot(page, `phone-${look}-filter-sheet`);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      await sheet.getByRole("button", { name: "Show 3 games" }).click();
      await search.fill("zzznothing");
      await page.getByRole("button", { name: /^Filters/ }).click();
      await expect(sheet.getByRole("button", { name: /^Owned/ })).toHaveText(/Owned\s*0/);
      await sheet.getByRole("button", { name: "Show 0 games" }).click();
      await expect(nothing(page)).toBeVisible();
      await tall(clear(page));
      await shot(page, `phone-${look}-nothing`);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      await clear(page).click();
      await expect(nothing(page)).toHaveCount(0);
      // Not the search field: that would bring the keyboard up.
      expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");

      for (const path of ["completed", "wishlist", "achievements", "activity"]) {
        await page.goto(path);
        await expect(page.locator("main h1").first()).toBeAttached();
        await page.waitForLoadState("networkidle");
        expect(await sideways(page), path).toBeLessThanOrEqual(0);
        if (path === "completed") await shot(page, `phone-${look}-completed`);
      }
    });
  }
});

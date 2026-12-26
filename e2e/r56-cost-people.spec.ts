/**
 * Round 56: what a game cost, and who you played with. The price from the right-click menu (with Undo) and the cost per
 * hour, names on a finished game that has no run, Completed filtered by a person, the two dashboard panels and a phone.
 * Makes its own games and removes them.
 */
import { expect, test, type Page } from "@playwright/test";

const H = { "x-gt-client": "e2e" };
const stamp = `Zzcost ${Date.now() % 1_000_000}`;
let n = 0;

const iso = (back: number) => {
  const d = new Date();
  d.setDate(d.getDate() - back);
  return d.toLocaleDateString("sv");
};

type G = { id: number; title: string };
const mine = async (page: Page) => (await (await page.request.get("api/games", { params: { q: stamp } })).json()) as G[];
const full = async (page: Page, id: number) =>
  (await (await page.request.get(`api/games/${id}`)).json()) as {
    game: { paidMinor: number | null; paidCurrency: string | null };
    playthroughs: { id: number; playedWith: string[] }[];
    completions: { id: number; playedWith: string[] }[];
  };

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("gt-style", "classic"));
});

test.afterEach(async ({ page }) => {
  for (const g of await mine(page)) await page.request.delete(`api/games/${g.id}`, { headers: H });
});

async function post(page: Page, path: string, data?: object) {
  const res = await page.request.post(path, { headers: H, data });
  expect(res.ok(), await res.text()).toBeTruthy();
  return (await res.json()).result;
}

async function patch(page: Page, path: string, data: object) {
  const res = await page.request.patch(path, { headers: H, data });
  expect(res.ok(), await res.text()).toBeTruthy();
}

async function game(page: Page) {
  const title = `${stamp} ${++n}`;
  const added = await post(page, "api/games", { title, platform: "PC", owned: true });
  return { id: added.id as number, title };
}

/** A game finished three days ago after 20 hours. */
async function completed(page: Page) {
  const g = await game(page);
  await post(page, `api/games/${g.id}/complete`, { completedOn: iso(3), played: "20h", score: 8 });
  return g;
}

/** A finished game as a spreadsheet brings it in: a completion with no run behind it. */
async function imported(page: Page) {
  const title = `${stamp} ${++n}`;
  const res = await page.request.post("api/import/seed?mode=merge", { headers: H, data: { completed: [{ title, platform: "PC", completedOn: iso(3), hoursPlayedMin: 600 }] } });
  expect(res.ok(), await res.text()).toBeTruthy();
  const g = (await mine(page)).find((x) => x.title === title)!;
  const d = await full(page, g.id);
  expect(d.playthroughs).toHaveLength(0);
  return { id: g.id, title };
}

const toast = (page: Page, text: string | RegExp) => page.locator(".toast", { hasText: text });
const row = (page: Page, id: number) => page.locator(`tr[data-game-id="${id}"]`);

/** Completed, every year, searched down to this spec's games. */
async function openCompleted(page: Page) {
  await page.goto("completed");
  await page.getByRole("group", { name: "Year" }).getByRole("button", { name: /^All/ }).click();
  await page.getByLabel("Search completed titles").fill(stamp);
}

const noSideways = (page: Page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

test("a price from the right-click menu, with Undo, and the cost per hour", async ({ page }) => {
  const g = await completed(page);
  await openCompleted(page);
  await row(page, g.id).click({ button: "right", position: { x: 40, y: 12 } });
  await page.getByRole("menuitem", { name: "Price paid…" }).click();

  const dlg = page.getByRole("dialog", { name: "Price paid" });
  const amount = dlg.getByLabel("Price paid");
  await expect(amount).toBeFocused();
  await dlg.getByRole("combobox", { name: "Currency" }).click();
  await page.getByRole("option", { name: "GBP", exact: true }).click();
  await amount.fill("lots");
  await amount.press("Enter");
  await expect(dlg.getByRole("alert")).toBeVisible();
  await amount.fill("£30");
  await amount.press("Enter");
  await expect(dlg).toBeHidden();
  const set = toast(page, `Set the price paid for ${g.title} to £30.00.`);
  await expect(set).toBeVisible();
  expect((await full(page, g.id)).game).toMatchObject({ paidMinor: 3000, paidCurrency: "GBP" });
  await expect(row(page, g.id)).toContainText("£30.00");
  await expect(row(page, g.id)).toContainText("£1.50");

  await set.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await full(page, g.id)).game.paidMinor).toBeNull();

  await patch(page, `api/games/${g.id}`, { paidMinor: 3000, paidCurrency: "GBP" });
  await page.goto(`completed?game=${g.id}`);
  const win = page.getByRole("dialog", { name: g.title });
  const fact = win.locator(".dw-fact", { hasText: "Paid" });
  await expect(fact).toContainText("£30.00");
  await expect(fact).toContainText("£1.50 an hour");

  // 0 is a gift: shown as Free, with no cost per hour.
  await patch(page, `api/games/${g.id}`, { paidMinor: 0 });
  await page.reload();
  await expect(fact).toContainText("Free");
  await expect(fact).not.toContainText("an hour");
});

test("names on a finished game with no run, and Completed filtered by person", async ({ page }) => {
  const g = await imported(page);
  const alone = await completed(page);
  await page.goto(`completed?game=${g.id}`);
  const win = page.getByRole("dialog", { name: g.title });
  await win.getByRole("tab", { name: "Runs" }).click();
  await win.getByRole("button", { name: "Edit run" }).click();
  const names = win.getByRole("combobox", { name: "Played with" });
  await names.fill("Alex");
  await names.press("Enter");
  await names.fill("Sam,");
  await win.getByRole("button", { name: "Save run" }).click();
  await expect(win.getByText("With Alex and Sam", { exact: true })).toBeVisible();
  const d = await full(page, g.id);
  expect(d.playthroughs).toHaveLength(0);
  expect(d.completions[0]!.playedWith).toEqual(["Alex", "Sam"]);

  await openCompleted(page);
  await expect(row(page, g.id)).toContainText("Alex, Sam");
  await expect(row(page, alone.id)).toBeVisible();
  await page.locator(".cp-bar").getByRole("button", { name: "Played with", exact: true }).click();
  await page.getByRole("menu", { name: "Filter by who you played with" }).getByLabel("Sam").check();
  await expect(row(page, g.id)).toBeVisible();
  await expect(row(page, alone.id)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Remove Played with filter" }).click();
  await expect(row(page, alone.id)).toBeVisible();
});

test("Mark complete starts with the run's names", async ({ page }) => {
  const g = await game(page);
  const { playthrough } = await post(page, `api/games/${g.id}/start`, { target: "Main", startedOn: iso(10) });
  await patch(page, `api/playthroughs/${playthrough.id}`, { playedWith: ["Robin"] });
  await page.goto(`playing?game=${g.id}`);
  const win = page.getByRole("dialog", { name: g.title });
  await win.getByRole("button", { name: "Mark complete" }).click();
  const dlg = page.getByRole("dialog", { name: "Mark complete" });
  await expect(dlg.getByRole("list", { name: "Played with" })).toContainText("Robin");
  const names = dlg.getByRole("combobox", { name: "Played with" });
  await names.fill("Alex");
  await names.press("Enter");
  await dlg.getByRole("button", { name: "Mark complete" }).click();
  await expect(toast(page, `${g.title} marked complete.`)).toBeVisible();
  await expect.poll(async () => (await full(page, g.id)).playthroughs[0]!.playedWith).toEqual(["Robin", "Alex"]);
});

test("the two dashboard panels, and a name opens Completed filtered to it", async ({ page }) => {
  const g = await completed(page);
  const other = await completed(page);
  await patch(page, `api/games/${g.id}`, { paidMinor: 3000, paidCurrency: "GBP", addedOn: iso(3) });
  const c = (await full(page, g.id)).completions[0]!;
  await patch(page, `api/completions/${c.id}`, { playedWith: ["Sam"] });
  await page.addInitScript(() => localStorage.setItem("gt.dashboard.layout", JSON.stringify({ order: [], vis: { spending: true, people: true } })));
  await page.goto("");

  const spent = page.locator(".chart-card", { hasText: "What you spent" });
  await expect(spent).toContainText("£30.00 on 1 game");
  await expect(spent).toContainText("Lowest cost per hour");
  await expect(spent).toContainText("£1.50 an hour");
  await spent.getByRole("button", { name: "Table" }).click();
  await expect(spent.getByRole("cell", { name: iso(3).slice(0, 4), exact: true })).toBeVisible();

  // A second currency gets its own figures behind a switch, never a sum.
  await patch(page, `api/games/${other.id}`, { paidMinor: 1000, paidCurrency: "EUR" });
  await page.reload();
  const switcher = spent.getByRole("group", { name: "Currency" });
  await switcher.getByRole("button", { name: "EUR" }).click();
  await expect(spent).toContainText("€10.00 on 1 game");
  await switcher.getByRole("button", { name: "GBP" }).click();
  await expect(spent).toContainText("£30.00 on 1 game");

  const who = page.locator(".chart-card", { hasText: "Who you play with" });
  await expect(who.getByRole("row", { name: /Sam/ })).toContainText("20h");
  await who.getByRole("link", { name: "Sam" }).click();
  await expect(page).toHaveURL(/\/completed/);
  await expect(page.getByRole("button", { name: "Remove Played with filter" })).toBeVisible();
  await expect(row(page, g.id)).toBeVisible();
  await expect(row(page, other.id)).toHaveCount(0);
});

test("Settings renames a person everywhere, with Undo", async ({ page }) => {
  const g = await imported(page);
  const c = (await full(page, g.id)).completions[0]!;
  await patch(page, `api/completions/${c.id}`, { playedWith: ["Sam"] });
  await page.goto("settings#people");
  await page.getByRole("button", { name: "Rename Sam" }).click();
  await page.getByLabel("New name for Sam").fill("Robin");
  await page.getByRole("button", { name: "Save name" }).click();
  const done = toast(page, "Renamed “Sam” to “Robin” (1 game).");
  await expect(done).toBeVisible();
  await expect.poll(async () => (await full(page, g.id)).completions[0]!.playedWith).toEqual(["Robin"]);
  await done.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await full(page, g.id)).completions[0]!.playedWith).toEqual(["Sam"]);
});

test("on a phone: price paid from the game window's More menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const g = await completed(page);
  await page.goto(`completed?game=${g.id}`);
  const win = page.getByRole("dialog", { name: g.title });
  await win.locator(".dw-bar").getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Price paid…" }).click();
  const dlg = page.getByRole("dialog", { name: "Price paid" });
  await noSideways(page);
  await dlg.getByLabel("Price paid").fill("19,99");
  await dlg.getByRole("button", { name: "Save price" }).click();
  await expect.poll(async () => (await full(page, g.id)).game.paidMinor).toBe(1999);
  await expect(win.getByText(/19\.99/).first()).toBeVisible();
  await noSideways(page);
});

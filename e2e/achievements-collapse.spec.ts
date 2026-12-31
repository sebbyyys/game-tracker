/**
 * Achievements page: per-game groups collapse and expand. Creates a few achievements through the API on 4 extra games
 * (so the page has more than 3 games) and undoes them afterwards. Needs AUTH_MODE=none, or E2E_PASSWORD.
 */
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });

async function signIn(page: Page) {
  await page.goto("./");
  const status = await (await page.request.get("api/auth/status")).json();
  if (status.authMode === "password" && !status.signedIn) {
    test.skip(!process.env.E2E_PASSWORD, "Instance needs a password: set E2E_PASSWORD");
    await page.getByLabel("Username").fill(process.env.E2E_USERNAME ?? "admin");
    await page.getByLabel("Password").fill(process.env.E2E_PASSWORD!);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  }
}

/** "Not started" starts folded; these games are new to achievements, so open it. */
const openSections = (page: Page) => page.addInitScript(() => localStorage.setItem("gt.achievements.sections", JSON.stringify({ none: true })));
const total = async (page: Page) => ((await (await page.request.get("api/achievements")).json()) as unknown[]).length;
const KEY = "gt.achievements.open";

let activities: number[] = [];
let titles: string[] = [];

test.beforeEach(async ({ page }) => {
  await openSections(page);
  await signIn(page);
  activities = [];
  titles = [];
  const games = (await (await page.request.get("api/games")).json()) as { id: number; title: string }[];
  const have = new Set(((await (await page.request.get("api/achievements")).json()) as { gameId: number }[]).map((a) => a.gameId));
  const fresh = games.filter((g) => !have.has(g.id)).slice(0, 4);
  test.skip(fresh.length < 4, "Needs 4 games without achievements");
  for (const g of fresh) {
    for (const name of ["Collapse A", "Collapse B"]) {
      const res = await page.request.post("api/achievements", { headers: { "x-gt-client": "1" }, data: { gameId: g.id, name: `${name} ${g.id}`, type: "Base" } });
      expect(res.ok()).toBeTruthy();
      activities.push(((await res.json()) as { activityId: number }).activityId);
    }
    titles.push(g.title);
  }
});

test.afterEach(async ({ page }) => {
  for (const id of activities.reverse()) await page.request.post(`api/activity/${id}/undo`, { headers: { "x-gt-client": "1" } });
});

test("starts collapsed with many games, toggles, remembers, expands all", async ({ page }) => {
  const before = (await total(page)) - 8;
  const nGames = new Set(((await (await page.request.get("api/achievements")).json()) as { gameId: number }[]).map((a) => a.gameId)).size;
  await page.goto("achievements?tab=all");
  const toggles = page.locator(".ach-chev[aria-expanded=false]");
  const first = page.getByRole("button", { name: `Achievements for ${titles[0]}` });
  await expect(first).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".ach-row")).toHaveCount(0);
  await expect(toggles.first()).toBeVisible();
  // Header still informative while collapsed.
  await expect(page.locator(".ach-group", { has: first })).toContainText("0 of 2 unlocked");

  // Keyboard: Enter opens, rows appear.
  await first.focus();
  await page.keyboard.press("Enter");
  await expect(first).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".ach-group", { has: first }).locator(".ach-row")).toHaveCount(2);
  await expect(page.locator(`#${await first.getAttribute("aria-controls")}`)).toBeVisible();

  // Selection survives collapsing, and the bar count stays.
  await page.locator(".ach-group", { has: first }).getByRole("checkbox").first().check();
  await expect(page.getByRole("region", { name: "Selected rows" })).toContainText("1 selected");
  await first.click();
  await expect(first).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("region", { name: "Selected rows" })).toContainText("1 selected");
  await page.getByRole("region", { name: "Selected rows" }).getByRole("button", { name: "Clear" }).click();

  // Clicking empty header space toggles; the title opens the drawer instead.
  await page.locator(".ach-group", { has: first }).locator(".ach-gsub").click();
  await expect(first).toHaveAttribute("aria-expanded", "true");
  await first.click();

  // Remembered after reload.
  await page.getByRole("button", { name: "Expand all" }).click();
  await expect(page.locator(".ach-row").first()).toBeVisible();
  const stored = JSON.parse((await page.evaluate((k) => localStorage.getItem(k), KEY))!);
  expect(stored.chosen).toBe(true);
  await page.reload();
  await expect(first).toHaveAttribute("aria-expanded", "true");
  await page.getByRole("button", { name: "Collapse all" }).click();
  await expect(page.locator(".ach-row")).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".ach-row")).toHaveCount(0);
  await expect(page.locator(".ach-tools").getByText(`${nGames} games`, { exact: true })).toBeVisible();
  expect(await total(page)).toBe(before + 8);
});

test("search auto-expands matches without changing what is remembered", async ({ page }) => {
  await page.goto("achievements?tab=all");
  await page.evaluate((k) => localStorage.removeItem(k), KEY);
  await page.reload();
  await expect(page.locator(".ach-row")).toHaveCount(0);
  const search = page.getByRole("searchbox", { name: "Search achievements" });
  await search.fill("Collapse A");
  await expect(page.locator(".ach-row")).toHaveCount(4);
  await expect(page.locator(".ach-chev[aria-expanded=true]").first()).toBeVisible();
  expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBeNull();
  await search.fill("");
  await expect(page.locator(".ach-row")).toHaveCount(0);
});

test("a corrupt stored value falls back to the defaults", async ({ page }) => {
  await page.goto("achievements?tab=all");
  await page.evaluate((k) => localStorage.setItem(k, "{not json"), KEY);
  await page.reload();
  await expect(page.getByRole("button", { name: "Expand all" })).toBeVisible();
  await expect(page.locator(".ach-row")).toHaveCount(0);
});

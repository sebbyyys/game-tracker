/** Check my data: the groups, opening a game on the right tab, "This is fine" with Undo, and the ways in. Makes its own bad data and removes it. */
import { expect, test, type Page } from "@playwright/test";
import { openSettings } from "./settings-helpers.ts";

const H = { "x-gt-client": "e2e" };
/** Digits sort before letters, so these games are in the first ten of every group. */
const stamp = `0 E2E ${Date.now()}`;
const names = { bare: `${stamp} bare`, forever: `${stamp} forever`, hours: `${stamp} hours`, late: `${stamp} late`, twin: `${stamp} twin` };
const ids: number[] = [];

async function make(page: Page, title: string, data: object = {}) {
  const r = await page.request.post("api/games", { headers: H, data: { title, platform: "Linux", releaseYear: 2020, hltbMain: 600, ...data } });
  const id = (await r.json()).result.id as number;
  ids.push(id);
  return id;
}
const post = async (page: Page, path: string, data: object) => {
  const r = await page.request.post(path, { headers: H, data });
  expect(r.ok(), await r.text()).toBe(true);
  return (await r.json()).result;
};

test.beforeAll(async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL });
  await make(page, names.bare, { hltbMain: null, platform: null, releaseYear: null });
  await make(page, names.forever, { hltbMain: null, ongoing: true });
  const hours = await make(page, names.hours, { hltb100: 600 });
  await post(page, `api/games/${hours}/complete`, { played: 40 * 60, completedOn: "2026-02-01" });
  // A dropped run that ends before it starts, and in the future.
  const late = await make(page, names.late);
  await post(page, `api/games/${late}/start`, { target: "Main", startedOn: "2026-03-01" });
  const { playthrough } = await post(page, `api/games/${late}/end-run`, { result: "dropped" });
  await page.request.patch(`api/playthroughs/${playthrough.id}`, { headers: H, data: { startedOn: "2031-02-01", endedOn: "2031-01-01" } });
  await make(page, names.twin);
  await make(page, names.twin);
  await page.close();
});

test.afterAll(async ({ browser, baseURL }) => {
  const page = await browser.newPage({ baseURL });
  const all = await (await page.request.get("api/data/check")).json();
  for (const f of all.hidden as { key: string; game: { title: string } }[]) if (f.game.title.startsWith(stamp)) await post(page, "api/data/check/fine", { key: f.key, fine: false });
  for (const id of ids) await page.request.delete(`api/games/${id}`, { headers: H });
  await page.close();
});

const group = (page: Page, title: string) => page.locator(".pn").filter({ has: page.getByRole("heading", { level: 2, name: title, exact: true }) });
const rowIn = (page: Page, title: string, game: string) => group(page, title).locator(".dchk-row").filter({ hasText: game });
const drawer = (page: Page) => page.getByRole("dialog");
const tab = (page: Page) => drawer(page).getByRole("tab", { selected: true });

test.describe("desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("lists what is wrong, and only that", async ({ page }) => {
    await page.goto("data-check");
    await expect(page.getByRole("heading", { level: 1, name: "Check my data" })).toBeVisible();
    await expect(page).toHaveTitle("Check my data · Game Tracker");
    await expect(page.getByText(/^Checked [\d,]+ games\.$/)).toBeVisible();
    await expect(rowIn(page, "No main-story length", names.bare)).toContainText("Backlog");
    await expect(rowIn(page, "No platform", names.bare)).toBeVisible();
    await expect(rowIn(page, "No release year", names.bare)).toBeVisible();
    await expect(rowIn(page, "Possible duplicates", names.twin)).toContainText("same title");
    await expect(rowIn(page, "Far more hours than expected", names.hours)).toContainText("Run 1: 40h 00m played, 100% takes 10h 00m");
    await expect(rowIn(page, "Finish date before start date", names.late)).toContainText("Run 1: started 1 Feb 2031, ended 1 Jan 2031");
    await expect(rowIn(page, "Dates in the future", names.late)).toContainText("Start date 1 Feb 2031, and 1 more");
    await expect(page.locator(".dchk-row").filter({ hasText: names.forever })).toHaveCount(0);
  });

  test("opens each game on the tab that fixes it", async ({ page }) => {
    await page.goto("data-check");
    await rowIn(page, "No main-story length", names.bare).getByRole("button", { name: names.bare }).first().click();
    await expect(tab(page)).toHaveText("Edit");
    await page.keyboard.press("Escape");
    await expect(drawer(page)).toHaveCount(0);
    await rowIn(page, "Finish date before start date", names.late).getByRole("button", { name: names.late }).first().click();
    await expect(tab(page)).toHaveText("Runs");
    await page.keyboard.press("Escape");
    await expect(drawer(page)).toHaveCount(0);
    await rowIn(page, "Possible duplicates", names.twin).getByRole("button", { name: /^Merge/ }).click();
    await expect(page.getByRole("dialog", { name: "Merge these games?" })).toBeVisible();
  });

  test("This is fine hides a finding, can be undone, and comes back when the value changes", async ({ page }) => {
    await page.goto("data-check");
    const row = rowIn(page, "Far more hours than expected", names.hours);
    const fine = row.getByRole("button", { name: `This is fine: ${names.hours}` });
    await fine.click();
    await expect(row).toHaveCount(0);
    await page.locator(".toasts").getByRole("button", { name: "Undo" }).click();
    await expect(row).toBeVisible();

    await fine.click();
    await expect(row).toHaveCount(0);
    await page.reload();
    await expect(row).toHaveCount(0);
    const kept = group(page, "Marked as fine");
    await kept.getByRole("button", { name: "Show them" }).click();
    await expect(kept.locator(".dchk-row").filter({ hasText: names.hours })).toContainText("Far more hours than expected");
    await kept.getByRole("button", { name: `Show again: ${names.hours}` }).click();
    await expect(row).toBeVisible();

    await fine.click();
    await expect(row).toHaveCount(0);
    const detail = await (await page.request.get(`api/games/${ids[2]}`)).json();
    await page.request.patch(`api/completions/${detail.completions[0].id}`, { headers: H, data: { played: 50 * 60 } });
    await page.reload();
    await expect(row).toContainText("50h 00m played");
  });

  test("is linked from Settings under Library, and in the command palette", async ({ page }) => {
    const sec = await openSettings(page, "data-check");
    await sec.getByRole("link", { name: "Check my data" }).click();
    await expect(page).toHaveURL(/\/data-check$/);
    await page.goto("backlog");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.keyboard.press("Control+k");
    await page.keyboard.type("check my data");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/data-check$/);
  });

  test("says when everything looks right", async ({ page }) => {
    await page.route("**/api/data/check", (r) => r.fulfill({ json: { checked: 12, findings: [], hidden: [] } }));
    await page.goto("data-check");
    await expect(page.getByRole("heading", { name: "Everything looks right" })).toBeVisible();
    await expect(page.getByText("Checked 12 games.")).toBeVisible();
  });
});

for (const width of [390, 360]) {
  test.describe(`phone ${width}`, () => {
    test.use({ viewport: { width, height: 844 }, hasTouch: true, isMobile: true });

    test("fits the screen, with 44px targets", async ({ page }) => {
      await page.goto("data-check");
      await expect(rowIn(page, "Possible duplicates", names.twin)).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      // .btn grows its hit area by 4px each way with ::after, so measure the box itself for everything.
      const small = await page.locator("main button, main a").evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height < 43.5).map((e) => e.textContent));
      expect(small).toEqual([]);
    });
  });
}

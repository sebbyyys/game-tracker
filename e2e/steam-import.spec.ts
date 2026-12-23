/**
 * The Steam import review against a mocked Steam library (no key needed, Steam is never called).
 * Every /api/import/steam request is intercepted, so nothing is imported into the instance.
 */
import { expect, test, type Page } from "@playwright/test";
import { pickOption } from "./select-helpers.ts";
import { openSettings } from "./settings-helpers.ts";

const WORDS = ["Star", "Void", "Hollow", "Neon", "Iron", "Crystal", "Shadow", "Pixel", "Rogue", "Ember", "Tide", "Frost", "Orbit", "Mecha", "Wild", "Quiet"];
const NOUNS = ["Knight", "Odyssey", "Tactics", "Garden", "Siege", "Racer", "Legends", "Depths", "Frontier", "Saga", "Arena", "Drift"];
function library(n: number) {
  const add = [];
  for (let i = 0; i < n; i++) {
    const never = i % 3 === 0;
    add.push({
      appId: 100000 + i,
      name: `${WORDS[i % WORDS.length]} ${NOUNS[Math.floor(i / WORDS.length) % NOUNS.length]} ${Math.floor(i / 192) + 1}`,
      playtimeMin: never ? 0 : (i * 37) % 6000,
      lastPlayedOn: never ? null : `2026-${String(1 + (i % 12)).padStart(2, "0")}-${String(1 + (i % 27)).padStart(2, "0")}`,
      playedBefore: !never,
    });
  }
  const tracked = [0, 1, 2, 3].map((i) => ({ gameId: 9000 + i, appId: 200000 + i, name: `Tracked Classic ${i + 1}`, playtimeMin: 600 * (i + 1), lastPlayedOn: "2026-06-01" }));
  return { steamId: "76561190000000001", owned: n + tracked.length, add, tracked, link: [], achievements: [], skipped: [] };
}

async function mockSteam(page: Page, n = 1500) {
  const applied: unknown[] = [];
  const result = library(n);
  await page.route("**/api/import/steam**", async (route) => {
    const u = new URL(route.request().url());
    const m = route.request().method();
    const job = { id: "11111111-1111-4111-8111-111111111111", state: "done", progress: { done: 0, total: 0, step: "" }, result, error: null };
    if (u.pathname.endsWith("/apply")) {
      applied.push(route.request().postDataJSON());
      return route.fulfill({ json: { result: { added: (applied.at(-1) as { add: number[] }).add.length, linked: 0, achievementsAdded: 0, achievementsUpdated: 0 }, activityId: 987654321 } });
    }
    if (m === "POST") return route.fulfill({ status: 202, json: job });
    if (u.pathname.includes("/preview/")) return route.fulfill({ json: job });
    return route.fulfill({ json: { configured: true } });
  });
  await page.route("**/api/activity/987654321/undo", (r) => r.fulfill({ json: { result: {}, activityId: 987654322 } }));
  return applied;
}

async function open(page: Page) {
  await openSettings(page, "steam");
  await page.getByRole("button", { name: "Check my Steam library" }).click();
  await expect(page.getByRole("group", { name: "Steam library" })).toBeVisible();
}

test("pick a subset of a big Steam library: filters, ranges, keyboard, apply and undo", async ({ page }) => {
  const applied = await mockSteam(page);
  await open(page);
  const list = page.getByRole("group", { name: "Steam library" });
  const bar = page.locator(".sv-apply");

  // Default: only games not in the tracker; the apply bar is disabled at zero.
  await expect(page.getByText("1500 shown, 0 of them selected")).toBeVisible();
  await expect(bar.getByText("0 selected")).toBeVisible();
  await expect(bar.getByRole("button", { name: "Apply" })).toBeDisabled();

  // The list is virtualized: far fewer rows in the DOM than games.
  expect(await list.locator(".sv-row").count()).toBeLessThan(80);

  // Search is instant.
  await page.getByLabel("Search your library").fill("hollow knight 1");
  const shown = await page.getByText(/\d+ shown, 0 of them selected/).textContent();
  expect(Number(shown!.split(" ")[0])).toBeLessThan(40);
  await page.getByLabel("Search your library").fill("");
  await expect(page.getByText("1500 shown")).toBeVisible();

  // Filters: never played, minimum play time, tracked games.
  await page.getByRole("button", { name: "Never played" }).click();
  await expect(page.getByText("500 shown")).toBeVisible();
  await page.getByRole("button", { name: "Never played" }).click();
  await pickOption(page, page.getByLabel("Minimum play time"), "50 hours or more");
  const few = Number((await page.getByText(/\d+ shown/).textContent())!.split(" ")[0]);
  expect(few).toBeGreaterThan(0);
  expect(few).toBeLessThan(1000);
  await pickOption(page, page.getByLabel("Minimum play time"), "Any");
  await page.getByRole("button", { name: "Already in tracker" }).click();
  await expect(page.getByText("1504 shown")).toBeVisible();
  await page.getByRole("button", { name: "Not in tracker" }).click();
  await expect(page.getByText("4 shown")).toBeVisible();
  await expect(list.getByText("In tracker").first()).toBeVisible();
  await page.getByRole("button", { name: "Not in tracker" }).click();
  await page.getByRole("button", { name: "Already in tracker" }).click();

  // Sort by most played puts the biggest first.
  await pickOption(page, page.getByLabel("Sort by"), "Most played");
  const first = list.locator(".sv-row").first();
  await expect(first).toContainText(/\d+h/);

  // Click, shift-click range, select none, invert.
  await list.getByRole("checkbox").nth(0).click();
  await list.getByRole("checkbox").nth(4).click({ modifiers: ["Shift"] });
  await expect(bar.getByText("5 selected")).toBeVisible();
  await page.locator(".sv-selbar").getByRole("button", { name: "Select none" }).click();
  await expect(bar.getByText("0 selected")).toBeVisible();
  await page.locator(".sv-selbar").getByRole("button", { name: "Select all shown" }).click();
  await expect(bar.getByText("1500 selected")).toBeVisible();
  await page.locator(".sv-selbar").getByRole("button", { name: "Invert" }).click();
  await expect(bar.getByText("0 selected")).toBeVisible();

  // Keyboard: focus the first row, arrow down, space.
  await list.getByRole("checkbox").nth(0).focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await expect(list.getByRole("checkbox").nth(1)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(list.getByRole("checkbox").nth(2)).toBeFocused();
  await page.keyboard.press("Space");
  await expect(bar.getByText("2 selected")).toBeVisible();
  await expect(list.getByRole("checkbox").nth(2)).toBeFocused();

  // Apply sends app ids only, shows the result and offers Undo.
  const add = bar.getByRole("button", { name: "Add 2 games" });
  await add.click();
  await expect(page.getByText("Imported from Steam").first()).toBeVisible();
  expect(applied).toHaveLength(1);
  expect((applied[0] as { add: number[] }).add).toHaveLength(2);
  await page.getByRole("button", { name: "Undo import" }).click();
  await expect(page.getByText("Import undone")).toBeVisible();
});

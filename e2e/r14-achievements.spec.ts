/**
 * Round 14: achievement targets ("Going for"). Creates its own throwaway game with hand-added achievements through the API
 * and deletes it at the end, so it doesn't depend on the dev data. Needs AUTH_MODE=none, or E2E_PASSWORD.
 */
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });

const HEADERS = { "x-gt-client": "1" };
const TITLE = `Targets Test ${Date.now()}`;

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

let gameId = 0;
test.beforeEach(async ({ page }) => {
  await signIn(page);
  const g = await (await page.request.post("api/games", { headers: HEADERS, data: { title: TITLE } })).json();
  gameId = g.result.id;
  const add = (data: object) => page.request.post("api/achievements", { headers: HEADERS, data: { gameId, ...data } });
  await add({ name: "Alpha Climb", description: "Reach the top.", rarityPct: 3.2 });
  await add({ name: "Beta Dash", description: "Be quick." });
  await add({ name: "Gamma Done", description: "Already got it.", status: "Unlocked", unlockedOn: "2026-12-01" });
});
test.afterEach(async ({ page }) => {
  if (gameId) await page.request.delete(`api/games/${gameId}`, { headers: HEADERS });
});

test("mark a target in the drawer: Going for, Hunting, then undo", async ({ page }) => {
  await page.goto(`achievements?game=${gameId}`);
  await page.getByRole("tab", { name: /^Achievements/ }).click();
  const panel = page.locator(".dw-pane[role=tabpanel]");

  // Sections and a clear locked / unlocked state, with counts.
  await expect(panel.getByText("1 / 3 unlocked", { exact: false })).toBeVisible();
  await expect(panel.getByRole("heading", { name: /^Going for/ })).toBeVisible();
  await expect(panel.getByRole("heading", { name: /^Locked/ })).toBeVisible();
  await expect(panel.getByRole("heading", { name: /^Unlocked/ })).toBeVisible();
  await expect(panel.locator(".tg-sec-locked .tg-row[data-state=locked]")).toHaveCount(2);
  await expect(panel.locator(".tg-sec-unlocked .tg-row[data-state=unlocked]")).toHaveCount(1);
  await expect(panel.locator(".tg-sec-unlocked")).toContainText(/Unlocked 1 Dec/);
  await expect(panel.locator(".tg-sec-locked")).toContainText("Locked");

  // Go for one: it moves to "Going for".
  const star = panel.getByRole("button", { name: "Go for Alpha Climb" });
  await expect(star).toHaveAttribute("aria-pressed", "false");
  await star.click();
  await expect(page.getByText("Going for Alpha Climb.")).toBeVisible();
  await expect(star).toHaveAttribute("aria-pressed", "true");
  await expect(panel.locator(".tg-sec-going .tg-row")).toHaveCount(1);
  await expect(panel.locator(".tg-sec-going")).toContainText("Alpha Climb");
  await expect(panel.locator(".tg-sec-locked .tg-row")).toHaveCount(1);
  await expect(panel).toContainText("0 of 1 targets done");

  // Chips show counts and filter.
  await expect(panel.getByRole("button", { name: /^Going for 1$/ })).toBeVisible();
  await panel.getByRole("button", { name: /^Locked 2$/ }).click();
  await expect(panel.locator(".tg-row")).toHaveCount(2);
  await panel.getByRole("button", { name: /^All 3$/ }).click();
  await panel.getByRole("searchbox", { name: "Search achievements" }).fill("gamma");
  await expect(panel.locator(".tg-row")).toHaveCount(1);
  await panel.getByRole("searchbox", { name: "Search achievements" }).fill("");

  // It shows in Hunting on the page.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("tab", { name: "All games" }).click();
  await page.getByRole("button", { name: "Hunting view" }).click();
  const group = page.locator(".tg-hgroup", { hasText: TITLE });
  await expect(group).toBeVisible();
  await expect(group).toContainText("0 / 1 targets done");
  await expect(group.getByRole("button", { name: "Go for Alpha Climb" })).toHaveAttribute("aria-pressed", "true");

  // Open the game on its Achievements tab from there.
  await group.getByRole("button", { name: new RegExp(`${TITLE}: open achievements`) }).click();
  // The title opens the One game tab with that game chosen.
  await expect(page).toHaveURL(/tab=one/);
  await expect(page.getByRole("heading", { name: TITLE, level: 2 })).toBeVisible();
  await page.getByRole("tab", { name: "All games" }).click();
  await page.getByRole("button", { name: "Hunting view" }).click();

  // Undo the star from its toast: it leaves Going for and Hunting.
  await page.goto("achievements?tab=all");
  await page.getByRole("button", { name: "Hunting view" }).click();
  await page.locator(".tg-hgroup", { hasText: TITLE }).getByRole("button", { name: "Go for Alpha Climb" }).click();
  await expect(page.getByText("Alpha Climb is no longer a target.")).toBeVisible();
  await expect(page.locator(".tg-hgroup", { hasText: TITLE })).toHaveCount(0);
  await page.locator(".toast", { hasText: "no longer a target" }).getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".tg-hgroup", { hasText: TITLE })).toBeVisible();
  // The undo put the target back.
  await page.goto(`achievements?game=${gameId}`);
  await page.getByRole("tab", { name: /^Achievements/ }).click();
  const list = (await (await page.request.get(`api/achievements?gameId=${gameId}`)).json()) as { name: string; target: boolean }[];
  expect(list.find((a) => a.name === "Alpha Climb")?.target).toBe(true);
});

test("bulk targets: go for all locked, clear targets; unlocking keeps a target as done", async ({ page }) => {
  await page.goto(`achievements?game=${gameId}`);
  await page.getByRole("tab", { name: /^Achievements/ }).click();
  const panel = page.locator(".dw-pane[role=tabpanel]");
  await panel.getByRole("button", { name: "Go for all locked" }).click();
  await expect(page.getByText("Going for 2 more.")).toBeVisible();
  await expect(panel.locator(".tg-sec-going .tg-row")).toHaveCount(2);
  await expect(panel).toContainText("0 of 2 targets done");

  // Unlock one by hand: it stays in Going for, now marked done.
  await panel.getByRole("button", { name: /^Beta Dash: Locked\. Mark unlocked$/ }).click();
  await expect(panel.locator(".tg-sec-going .tg-row[data-state=unlocked]")).toHaveCount(1);
  await expect(panel.locator(".tg-sec-going")).toContainText("Done");
  await expect(panel).toContainText("1 of 2 targets done");

  await panel.getByRole("button", { name: "Clear targets" }).click();
  await expect(panel.locator(".tg-sec-going .tg-row")).toHaveCount(0);
  await expect(panel.getByText("Nothing yet. Press the star")).toBeVisible();
});

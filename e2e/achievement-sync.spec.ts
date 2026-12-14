/**
 * Steam achievement sync in the drawer and on the Achievements page. The sync and the tracking switch's write are
 * intercepted, so Steam is never called and nothing in the instance changes.
 */
import { expect, test } from "@playwright/test";

const GAME = 98; // a game with a Steam app id in the dev data

test("drawer: switch tracking and sync now", async ({ page }) => {
  const patches: unknown[] = [];
  let syncs = 0;
  await page.route(new RegExp(`/api/games/${GAME}$`), async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    patches.push(route.request().postDataJSON());
    const game = await (await route.fetch({ method: "GET" })).json().catch(() => ({}));
    return route.fulfill({ json: { result: game, activityId: 987654321 } });
  });
  await page.route(`**/api/games/${GAME}/achievements/sync`, (route) => {
    syncs++;
    return route.fulfill({ json: { result: { gameId: GAME, title: "Test game", added: 12, unlocked: 3, updated: 0, total: 12, unlockedTotal: 3, skipped: null }, activityId: 987654322 } });
  });

  await page.goto(`playing?game=${GAME}`);
  const drawer = page.getByRole("dialog");
  await drawer.getByRole("tab", { name: "Achievements" }).click();
  const group = drawer.getByRole("group", { name: "Track achievements" });
  await expect(group.getByRole("button", { name: "Automatic" })).toHaveAttribute("aria-pressed", "true");
  await expect(drawer.getByText(/Last synced/)).toBeVisible();

  await group.getByRole("button", { name: "Never" }).click();
  await expect.poll(() => patches.length).toBe(1);
  expect(patches[0]).toEqual({ trackAchievements: false });

  await drawer.getByRole("button", { name: "Sync now" }).click();
  await expect.poll(() => syncs).toBe(1);
  await expect(page.getByText("Synced Test game: 12 added, 3 unlocked.")).toBeVisible();
});

test("Achievements page shows the sync status line", async ({ page }) => {
  await page.route("**/api/achievements/sync/status", (route) =>
    route.fulfill({ json: { configured: true, enabled: true, running: false, lastRunAt: new Date(Date.now() - 3 * 3600_000).toISOString(), lastRun: null, nextRunAt: new Date(Date.now() + 3 * 3600_000).toISOString(), tracked: 14 } }),
  );
  await page.goto("achievements");
  await expect(page.getByRole("status").filter({ hasText: "Syncing 14 games from Steam" })).toBeVisible();
});

/**
 * Steam achievement sync in the drawer and on the Achievements page. The sync and the tracking switch's write are
 * intercepted, so Steam is never called and nothing in the instance changes.
 */
import { expect, test } from "@playwright/test";

test("drawer: switch tracking and sync now", async ({ page, request }) => {
  // A made-up game with a Steam app id; reads show it as tracked and synced before.
  const headers = { "x-gt-client": "1" };
  const made = await request.post("api/games", { headers, data: { title: `Zz e2e sync ${Date.now()}`, steamAppId: 900_000_000 + (Date.now() % 1_000_000) } });
  expect(made.ok()).toBeTruthy();
  const GAME = ((await made.json()) as { result: { id: number } }).result.id;
  try {
    const synced = (g: Record<string, unknown>) => (g.id === GAME ? { ...g, trackAchievements: true, achievementsSyncedAt: "2026-12-01T10:00:00.000Z" } : g);
    await page.route(/\/api\/games(\/\d+)?(\?.*)?$/, async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const res = await route.fetch();
      const body = await res.json().catch(() => null);
      if (!body) return route.fulfill({ response: res });
      return route.fulfill({ response: res, json: Array.isArray(body) ? body.map(synced) : synced(body) });
    });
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
  } finally {
    await request.delete(`api/games/${GAME}`, { headers });
  }
});

test("Achievements page shows the sync status line", async ({ page }) => {
  await page.route("**/api/achievements/sync/status", (route) =>
    route.fulfill({ json: { configured: true, enabled: true, running: false, lastRunAt: new Date(Date.now() - 3 * 3600_000).toISOString(), lastRun: null, nextRunAt: new Date(Date.now() + 3 * 3600_000).toISOString(), tracked: 14 } }),
  );
  await page.goto("achievements");
  await expect(page.getByRole("status").filter({ hasText: "Syncing 14 games from Steam" })).toBeVisible();
});

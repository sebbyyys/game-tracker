/** Achievements: open the full game drawer from the One game header and By game, and the sync buttons. Steam is never called. */
import { expect, test } from "@playwright/test";

const status = (over: Record<string, unknown>) => ({ configured: true, enabled: true, running: false, lastRunAt: null, lastRun: null, nextRunAt: null, tracked: 3, ...over });

test("One game: the title and the open button open the game drawer", async ({ page }) => {
  await page.goto("achievements");
  const head = page.getByTestId("one-game").locator(".ao-head");
  const name = (await head.locator("h2").innerText()).trim();
  await head.getByRole("button", { name, exact: true }).click();
  await expect(page.getByRole("dialog").first()).toBeVisible();
  await expect(page).toHaveURL(/game=\d+/);
  await page.keyboard.press("Escape");
  await expect(page).not.toHaveURL(/game=\d+/);
  await head.getByRole("button", { name: `Open game: ${name}` }).click();
  await expect(page).toHaveURL(/game=\d+/);
});

test("By game: a small icon button opens the drawer without collapsing the group", async ({ page }) => {
  await page.goto("achievements?tab=all");
  await page.getByRole("button", { name: "By game" }).click().catch(() => undefined);
  const group = page.locator(".ach-group").first();
  const chev = group.locator(".ach-chev");
  const was = await chev.getAttribute("aria-expanded");
  await group.getByRole("button", { name: /^Open game: / }).click();
  await expect(page).toHaveURL(/game=\d+/);
  await expect(chev).toHaveAttribute("aria-expanded", was!);
});

test("sync buttons are disabled when Steam isn't set up", async ({ page }) => {
  await page.route("**/api/achievements/sync/status", (r) => r.fulfill({ json: status({ configured: false }) }));
  await page.goto("achievements");
  await expect(page.getByRole("button", { name: "Sync all" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Sync achievements" })).toBeDisabled();
});

test("sync all and sync one game call the sync routes", async ({ page, request }) => {
  const summary = (await (await request.get("api/achievements/summary")).json()) as { gameId: number }[];
  test.skip(summary.length === 0, "needs a game with achievements");
  const pick = summary[0]!;
  // Show the game as linked to a Steam app, so the button is enabled whatever the data.
  const linked = (g: Record<string, unknown>) => (g.id === pick.gameId ? { ...g, steamAppId: 12345 } : g);
  await page.route(/\/api\/games(\?.*)?$/, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const res = await route.fetch();
    return route.fulfill({ response: res, json: ((await res.json()) as Record<string, unknown>[]).map(linked) });
  });
  let all = 0;
  let one = 0;
  await page.route("**/api/achievements/sync/status", (r) => r.fulfill({ json: status({}) }));
  await page.route("**/api/achievements/sync", (r) => {
    if (r.request().method() !== "POST") return r.fallback();
    all++;
    return r.fulfill({ json: { at: new Date().toISOString(), games: 0, added: 0, unlocked: 0, skipped: 0, stoppedBecause: null } });
  });
  await page.route(`**/api/games/${pick.gameId}/achievements/sync`, (r) => {
    one++;
    return r.fulfill({ json: { result: { gameId: pick.gameId, title: "Test game", added: 0, unlocked: 0, updated: 0, total: 1, unlockedTotal: 0, skipped: null }, activityId: null } });
  });
  await page.goto(`achievements?tab=one&gameId=${pick.gameId}`);
  await page.getByRole("button", { name: "Sync all" }).click();
  await expect.poll(() => all).toBe(1);
  await expect(page.getByText("Everything is up to date.")).toBeVisible();
  await page.getByRole("button", { name: "Sync achievements" }).click();
  await expect.poll(() => one).toBe(1);
  await expect(page.getByText("Test game is already up to date.")).toBeVisible();
});

import { expect, test, type Page } from "@playwright/test";

/** The Midnight home: Continue playing, Play rhythm, key numbers. Classic keeps its own layout. */

test.describe("Midnight dashboard", () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("gt-style", "midnight");
      localStorage.removeItem("gt.dashboard.layout.midnight");
    });
  });

  test("Continue playing shows the game and its stats", async ({ page }) => {
    // Off by default since the hero shows the same game; it can still be added.
    await page.addInitScript(() => localStorage.setItem("gt.dashboard.layout.midnight", JSON.stringify({ order: [], vis: { continue: true, nowplaying: false }, size: {} })));
    await page.goto("/");
    const hero = page.getByRole("region", { name: "Continue playing" }).or(page.locator("section.hc"));
    await expect(hero.first().getByRole("heading", { name: "Continue playing" })).toBeVisible();
    for (const label of ["Game time", "Last played", "Achievements", "This week", "Started"]) await expect(hero.first().locator(".hc-stat dt", { hasText: label })).toBeVisible();
    await expect(hero.first().locator(".hc-stat")).toHaveCount(6);
    await expect(hero.first().getByRole("button", { name: "Details" })).toBeVisible();
    await expect(page.locator(".pband")).toHaveCount(0);
  });

  test("Play rhythm draws 84 days, or says what will fill it", async ({ page }) => {
    await page.goto("/");
    const rhythm = page.locator("section.rh");
    await expect(rhythm.getByRole("heading", { name: "Play rhythm" })).toBeVisible();
    const cells = rhythm.locator(".rh-cell");
    if (await cells.count()) {
      await expect(cells).toHaveCount(84);
      await expect(rhythm.getByRole("img", { name: /Daily play time over the last 12 weeks/ })).toBeVisible();
      await expect(rhythm.getByText("Longest streak")).toBeVisible();
    } else {
      await expect(rhythm.getByText(/once Steam sync or logged sessions add some/)).toBeVisible();
    }
  });

  // The deal card and the key numbers are off to start with since round 66; both are added under Edit dashboard.
  const withDeal = (page: Page) => page.addInitScript(() => localStorage.setItem("gt.dashboard.layout.midnight", JSON.stringify({ v: 3, order: [], vis: { deal: true, kpis: true }, size: {} })));

  test("the wishlist deal is hidden when nothing is on sale", async ({ page }) => {
    await withDeal(page);
    await page.route("**/api/wishlist", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const res = await route.fetch();
      const j = (await res.json()) as { items: { price: { cutPct: number | null } }[] };
      for (const i of j.items) i.price.cutPct = null;
      await route.fulfill({ response: res, json: j });
    });
    await page.goto("/");
    await expect(page.locator("section.kp")).toBeVisible();
    await expect(page.getByLabel("Wishlist deal")).toHaveCount(0);
  });

  test("the wishlist deal shows the best discount", async ({ page }) => {
    await withDeal(page);
    await page.route("**/api/wishlist", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const res = await route.fetch();
      const j = (await res.json()) as { items: { title: string; price: Record<string, unknown> }[] };
      for (const it of j.items) it.price = { ...it.price, cutPct: null };
      const first = j.items[0];
      if (first) first.price = { ...first.price, currentMinor: 1799, regularMinor: 2999, cutPct: 40, currency: "GBP", store: "Steam" };
      await route.fulfill({ response: res, json: j });
    });
    await page.goto("/");
    const deal = page.getByLabel("Wishlist deal");
    await expect(deal).toContainText("40% off");
    await expect(deal.getByRole("link", { name: "See prices" })).toBeVisible();
  });

  test("Classic keeps its own default layout", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("gt-style", "classic"));
    await page.goto("/");
    await expect(page.locator(".pband")).toBeVisible();
    await expect(page.locator("section.hc")).toHaveCount(0);
  });
});

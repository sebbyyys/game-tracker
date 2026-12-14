/**
 * Regenerates the README screenshots in docs/screenshots/ from a running instance.
 * Skipped unless README_SHOTS=1. Never captures Settings or the sign-in page.
 *
 *   README_SHOTS=1 E2E_BASE_URL=http://127.0.0.1:5173 pnpm exec playwright test e2e/readme-shots.spec.ts
 */
import { expect, test, type Page } from "@playwright/test";

test.skip(!process.env.README_SHOTS, "Set README_SHOTS=1 to regenerate the README screenshots");
test.use({ viewport: { width: 1440, height: 900 } });

const OUT = "docs/screenshots";

async function ready(page: Page, extra = 0) {
  await page.waitForLoadState("networkidle");
  await expect(page.locator(".skel")).toHaveCount(0, { timeout: 10_000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1500 + extra);
}

const shots: [string, string, "dark" | "light"][] = [
  ["dashboard", "./", "dark"],
  ["backlog", "backlog", "dark"],
  ["wishlist", "wishlist", "dark"],
  ["achievements", "achievements", "dark"],
  ["dashboard-light", "./", "light"],
];

for (const [name, path, theme] of shots) {
  test(`shot ${name}`, async ({ page }) => {
    await page.goto(`${path}${path.includes("?") ? "&" : "?"}theme=${theme}`);
    await ready(page);
    await page.screenshot({ path: `${OUT}/${name}.png` });
  });
}

test("shot pick for tonight", async ({ page }) => {
  await page.goto("./?pick=1&theme=dark");
  await ready(page);
  await page.screenshot({ path: `${OUT}/pick.png` });
});

test("shot game drawer", async ({ page }) => {
  const playing = await (await page.request.get("api/views/playing")).json();
  const id = playing.rows[0].game.id;
  await page.goto(`playing?game=${id}&theme=dark`);
  await expect(page.getByRole("dialog")).toBeVisible();
  await ready(page);
  await page.screenshot({ path: `${OUT}/drawer.png` });
});

test("shot add game picker", async ({ page }) => {
  // The search is mocked. The first result uses the cover of a game already in the app with the same title.
  const art = await page.request.get("api/games/98/art/header");
  const cover = await art.body();
  await page.route("**/api/igdb/cover/*", (r) => r.fulfill({ status: 200, contentType: "image/jpeg", body: cover }));
  await page.route("**/api/gameinfo/steam-header/*", (r) => r.fulfill({ status: 404, body: "" }));
  await page.route("**/api/gameinfo/search*", (r) =>
    r.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        source: "igdb",
        results: [
          { igdbId: 1, title: "Batman: Arkham Origins Blackgate", year: 2013, platforms: ["PC (Microsoft Windows)", "PlayStation Vita"], genres: ["Platform", "Adventure"], isDlc: false, summary: "A side-scrolling Batman adventure set in Blackgate prison.", rating: 62, coverImageId: "co1", steamAppId: 267490, times: { mainMin: 445, extraMin: 600, fullMin: 865 }, alreadyInTracker: null },
          { igdbId: 2, title: "Batman: Arkham Origins", year: 2013, platforms: ["PC (Microsoft Windows)", "PlayStation 3"], genres: ["Adventure"], isDlc: false, summary: "A younger Batman faces eight assassins on Christmas Eve.", rating: 72, coverImageId: null, steamAppId: null, times: { mainMin: 750, extraMin: 1080, fullMin: 1800 }, alreadyInTracker: null },
          { igdbId: 3, title: "Batman: Arkham Origins - Cold, Cold Heart", year: 2014, platforms: ["PC (Microsoft Windows)"], genres: ["Adventure"], isDlc: true, summary: null, rating: null, coverImageId: null, steamAppId: null, times: null, alreadyInTracker: null },
        ],
      }),
    }),
  );
  await page.goto("backlog?add=1&theme=dark");
  const dlg = page.getByRole("dialog", { name: "Add game" });
  await dlg.getByRole("combobox", { name: "Search for a game" }).fill("arkham origins");
  await expect(dlg.getByRole("option")).toHaveCount(3);
  await page.waitForTimeout(1000);
  await page.screenshot({ path: `${OUT}/add-game.png` });
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  test("shot phone dashboard", async ({ page }) => {
    await page.goto("./?theme=dark");
    await ready(page);
    await page.screenshot({ path: `${OUT}/phone.png` });
  });
});

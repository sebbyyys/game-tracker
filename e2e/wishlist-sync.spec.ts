/**
 * Steam wishlist sync: the "ask" banner and review dialog on the Wishlist page, the From Steam marker and note, the
 * three-way setting in Settings, and the key shop price block. Server answers are mocked with page.route (nothing is
 * saved), so no real data changes and nothing outside the app is called.
 */
import { expect, test, type Page } from "@playwright/test";
import { openSettings } from "./settings-helpers.ts";

test.use({ viewport: { width: 1440, height: 900 } });

const PENDING = [
  { appId: 1030300, title: "Hollow Knight: Silksong", type: "Game", addedOn: "2026-10-05" },
  { appId: 1145350, title: "Hades II", type: "Game", addedOn: null },
  { appId: 2000001, title: "Some Expansion", type: "DLC", addedOn: null },
];

async function mock(page: Page, opts: { mode: "ask" | "auto" | "off"; pending?: typeof PENDING; fromSteam?: boolean }) {
  const calls: { path: string; json: unknown }[] = [];
  let pending = [...(opts.pending ?? [])];
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    try {
      const res = await route.fetch();
      const body = await res.json();
      body.steam = { ...body.steam, wishlistSync: opts.mode };
      await route.fulfill({ response: res, json: body });
    } catch {
      /* the page navigated away or closed while this was in flight: the response is gone, nothing to answer */
    }
  });
  await page.route("**/api/steam/sync/status", (r) => r.fulfill({ json: { configured: true, playtime: { lastRunAt: null, lastError: null }, wishlist: { lastRunAt: new Date().toISOString(), lastError: null, added: 0 } } }));
  await page.route("**/api/steam/wishlist/pending", (r) => r.fulfill({ json: { items: pending } }));
  await page.route("**/api/steam/wishlist/add", async (r) => {
    const json = r.request().postDataJSON() as { appIds: number[] };
    calls.push({ path: "add", json });
    pending = pending.filter((p) => !json.appIds.includes(p.appId));
    await r.fulfill({ json: { result: { added: json.appIds.length }, activityId: 1 } });
  });
  await page.route("**/api/steam/wishlist/ignore", async (r) => {
    const json = r.request().postDataJSON() as { appIds: number[] };
    calls.push({ path: "ignore", json });
    pending = pending.filter((p) => !json.appIds.includes(p.appId));
    await r.fulfill({ json: { ignored: json.appIds.length } });
  });
  if (opts.fromSteam) {
    await page.route("**/api/wishlist", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const res = await route.fetch();
      const body = await res.json();
      if (body.items[0]) body.items[0].fromSteam = true;
      await route.fulfill({ response: res, json: body });
    });
  }
  return calls;
}

async function open(page: Page) {
  await page.goto("./");
  await page.evaluate(() => localStorage.setItem("gt.wishlist.view", "table"));
  await page.goto("wishlist");
  await expect(page.getByRole("heading", { name: "Wishlist", level: 1 })).toBeVisible();
  await expect(page.locator(".skel, .skr, .skc")).toHaveCount(0);
}

test("ask mode: a banner counts the waiting games and the dialog adds or ignores them", async ({ page }) => {
  const calls = await mock(page, { mode: "ask", pending: PENDING });
  await open(page);
  const banner = page.getByRole("status").filter({ hasText: "on your Steam wishlist" });
  await expect(banner).toContainText("3 games on your Steam wishlist aren't here yet.");
  await expect(page.getByText("wait for your OK")).toBeVisible();
  await banner.getByRole("button", { name: "Review" }).click();
  const dlg = page.getByRole("dialog", { name: "Games on your Steam wishlist" });
  await expect(dlg.getByRole("checkbox")).toHaveCount(3);
  await dlg.getByRole("checkbox", { name: /Some Expansion/ }).uncheck();
  await dlg.getByRole("button", { name: /^Ignore/ }).click();
  await expect(dlg).toBeHidden();
  expect(calls).toEqual([{ path: "ignore", json: { appIds: [1030300, 1145350] } }]);
});

test("ask mode: Add sends the picked games and the banner goes away when none are left", async ({ page }) => {
  const calls = await mock(page, { mode: "ask", pending: PENDING.slice(0, 1) });
  await open(page);
  await expect(page.getByText("1 game on your Steam wishlist isn't here yet.")).toBeVisible();
  await page.getByRole("button", { name: "Review" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /^Add/ }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  expect(calls).toEqual([{ path: "add", json: { appIds: [1030300] } }]);
  await expect(page.getByText("isn't here yet")).toBeHidden();
});

test("auto mode: the note links to Settings and synced games carry a From Steam marker", async ({ page }) => {
  await mock(page, { mode: "auto", fromSteam: true });
  await open(page);
  await expect(page.getByText("Synced from your Steam wishlist every 3 hours.")).toBeVisible();
  await expect(page.getByText("From Steam").first()).toBeVisible();
  await expect(page.getByText("aren't here yet")).toBeHidden();
  await page.getByRole("button", { name: "Change in Settings" }).click();
  await expect(page).toHaveURL(/\/settings/);
  await expect(page.locator("#steam")).toBeInViewport();
});

test("off mode: no note and no banner", async ({ page }) => {
  await mock(page, { mode: "off", pending: PENDING });
  await open(page);
  await expect(page.getByText("Synced from your Steam wishlist")).toBeHidden();
  await expect(page.getByText("wait for your OK")).toBeHidden();
});

test("Settings: the three modes are a choice and save as a mode", async ({ page }) => {
  await mock(page, { mode: "ask" });
  await page.route("**/api/import/steam", (r) => r.fulfill({ json: { configured: true } }));
  let put: { steam?: { wishlistSync?: string } } | null = null;
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() === "PUT") {
      put = route.request().postDataJSON();
      return route.fulfill({ json: { result: {}, activityId: 1 } });
    }
    return route.fallback();
  });
  await openSettings(page, "steam");
  const group = page.getByRole("group", { name: "New games on my Steam wishlist" });
  await expect(group.getByRole("button", { name: "Ask before adding" })).toHaveAttribute("aria-pressed", "true");
  await group.getByRole("button", { name: "Add automatically" }).click();
  await page.getByRole("button", { name: /^Save/ }).first().click();
  await expect.poll(() => put).toMatchObject({ steam: { wishlistSync: "auto" } });
});

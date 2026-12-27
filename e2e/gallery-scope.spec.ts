/**
 * Gallery cards keep their box when selected, the Backlog scope control (Owned | All, in Filters), and Lookup gone from the nav.
 * Read-only: nothing is created or changed, only view and scope choices in localStorage.
 */
import { expect, test, type Page } from "@playwright/test";
import { openFilters, openView, startSelecting } from "./backlog-helpers.ts";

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

async function open(page: Page, path: string, set: Record<string, string> = {}) {
  await signIn(page);
  await page.evaluate((kv) => Object.entries(kv).forEach(([k, v]) => localStorage.setItem(k, v)), { [`gt.${path}.view`]: "gallery", ...set });
  await page.goto(path);
  await expect(page.locator(".gl-card").first()).toBeVisible();
}

/** A card's size and its place in the grid. The page may shift as a whole when a selection bar appears above the grid, so the y is measured from the first card. */
const box = async (page: Page, i: number) => {
  const b = (await page.locator(".gl-card").nth(i).boundingBox())!;
  const top = (await page.locator(".gl-card").first().boundingBox())!;
  return { x: b.x, dy: b.y - top.y, width: b.width, height: b.height };
};

for (const path of ["wishlist", "backlog"]) {
  test(`${path} gallery: a selected card keeps exactly its size`, async ({ page }) => {
    await open(page, path);
    // On the Backlog the checkboxes come with View, then Select.
    if (path === "backlog") await startSelecting(page);
    const before = await box(page, 0);
    const neighbour = await box(page, 1);
    const metaBefore = (await page.locator(".gl-card").first().locator(".gl-meta").boundingBox())!.height;
    await page.locator(".gl-card").first().hover();
    await page.locator(".gl-card").first().locator(".gl-chk").check();
    await expect(page.locator(".gl-card.is-sel")).toHaveCount(1);
    await page.mouse.move(0, 0);
    expect(await box(page, 0)).toEqual(before);
    expect(await box(page, 1)).toEqual(neighbour);
    expect((await page.locator(".gl-card").first().locator(".gl-meta").boundingBox())!.height).toBe(metaBefore);
    // The x key on a focused card does the same.
    await page.locator(".gl-open").nth(1).focus();
    await page.keyboard.press("x");
    await expect(page.locator(".gl-card.is-sel")).toHaveCount(2);
    expect(await box(page, 1)).toEqual(neighbour);
    await page.keyboard.press("x");
    await expect(page.locator(".gl-card.is-sel")).toHaveCount(1);
    await page.locator(".gl-card").first().locator(".gl-chk").uncheck();
    expect(await box(page, 0)).toEqual(before);
  });
}

test("backlog scope: owned by default, switching changes the count and is remembered", async ({ page }) => {
  await signIn(page);
  await page.evaluate(() => localStorage.removeItem("gt.backlog.scope"));
  const rows = (await (await page.request.get("api/views/backlog")).json()).rows as { row: { owned: boolean } }[];
  const owned = rows.filter((r) => r.row.owned).length;
  const wish = rows.length - owned;
  expect(wish).toBeGreaterThan(0);
  await page.goto("backlog");
  const seg = (await openFilters(page)).getByRole("group", { name: "Show owned or wishlist games" });
  await expect(seg.getByRole("button", { name: /^Owned/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".bl-count")).toHaveText(`${owned} games`);
  await expect(page.locator(".status")).toContainText(`${owned}`);
  await seg.getByRole("button", { name: /^All/ }).click();
  await expect(page.locator(".bl-count")).toHaveText(`${rows.length} games`);
  expect(await page.evaluate(() => localStorage.getItem("gt.backlog.scope"))).toBe("all");
  await page.reload();
  await expect(page.locator(".bl-count")).toHaveText(`${rows.length} games`);
  await openFilters(page);
  await expect(seg.getByRole("button", { name: /^All/ })).toHaveAttribute("aria-pressed", "true");
  // The sidebar number matches the default scope.
  await expect(page.getByRole("link", { name: /^Backlog/ }).locator(".cnt")).toHaveText(String(owned));
  // "Wishlist only" is gone (the wishlist has its own page): a stored choice of it shows the owned games.
  await page.evaluate(() => localStorage.setItem("gt.backlog.scope", "wishlist"));
  await page.reload();
  await expect(page.locator(".bl-count")).toHaveText(`${owned} games`);
  await page.evaluate(() => localStorage.removeItem("gt.backlog.scope"));
});

test("backlog scope: Export CSV follows it", async ({ page }) => {
  await signIn(page);
  await page.evaluate(() => localStorage.setItem("gt.backlog.scope", "all"));
  const rows = (await (await page.request.get("api/views/backlog")).json()).rows as unknown[];
  await page.goto("backlog");
  await expect(page.locator(".bl-count")).toHaveText(`${rows.length} games`);
  const download = page.waitForEvent("download");
  await (await openView(page)).getByRole("button", { name: "Export CSV" }).click();
  const file = await download;
  const text = await (await import("node:fs/promises")).readFile((await file.path())!, "utf8");
  expect(text.trim().split(/\r?\n/).length).toBe(rows.length + 1);
  await page.evaluate(() => localStorage.removeItem("gt.backlog.scope"));
});

test("Lookup is not in the nav, the phone More menu or the palette, but the page still opens", async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: /Lookup/ })).toHaveCount(0);
  await page.keyboard.press("Control+k");
  await page.getByPlaceholder("Search games, sections and commands").fill("lookup");
  await expect(page.getByRole("option", { name: /^Lookup/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.goto("lookup");
  await expect(page.getByRole("heading", { name: "Lookup", level: 1 })).toBeVisible();
});

test("Lookup is not in the phone More menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.getByRole("button", { name: "More", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Achievements" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Lookup" })).toHaveCount(0);
});

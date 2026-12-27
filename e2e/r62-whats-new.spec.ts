/**
 * What's new: the page from Settings and the palette, its search, the mark for an update this device hasn't seen (a row
 * in the sidebar, a dot on More on a phone), and the phone width.
 */
import { expect, test, type Page } from "@playwright/test";
import { openSettings } from "./settings-helpers.ts";

test.use({ viewport: { width: 1440, height: 900 } });
const KEY = "gt.whatsnew.seen";

const heading = (page: Page) => page.getByRole("heading", { level: 1, name: "What's new" });
const updates = (page: Page) => page.locator("main .wn-up");
const sideRow = (page: Page) => page.locator(".side-foot").getByRole("link", { name: /What's new/ });
const seen = (page: Page) => page.evaluate((k) => localStorage.getItem(k), KEY);
/** As a device that last saw an earlier round. */
async function older(page: Page) {
  await page.goto("./");
  await expect.poll(() => seen(page)).not.toBeNull();
  await page.evaluate((k) => localStorage.setItem(k, "1"), KEY);
  await page.reload();
}

test("opens from Settings, and search filters and clears", async ({ page }) => {
  await openSettings(page, "api");
  await page.getByRole("link", { name: "See what has changed" }).click();
  await expect(heading(page)).toBeVisible();
  await expect(page).toHaveTitle("What's new · Game Tracker");
  await expect(page.getByRole("heading", { level: 2 }).first()).toHaveText(/^\d{1,2} [A-Z][a-z]+ \d{4}$/);
  const all = await updates(page).count();
  expect(all).toBeGreaterThan(10);

  const find = page.getByRole("searchbox", { name: "Find a change" });
  await find.fill("ROUNDS 36 to");
  await expect(updates(page)).toHaveCount(1);
  await expect(updates(page)).toContainText("Rounds 36 to 38");
  await find.fill("zzzz no such thing");
  await expect(updates(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(find).toHaveValue("");
  await expect(find).toBeFocused();
  await expect(updates(page)).toHaveCount(all);
});

test("the palette finds it by changelog", async ({ page }) => {
  await page.goto("./");
  // The shortcut is only listened for once the app is up.
  await expect.poll(() => seen(page)).not.toBeNull();
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Search" }).fill("changelog");
  await page.getByRole("option", { name: "What's new" }).click();
  await expect(heading(page)).toBeVisible();
});

test("a new device shows no mark", async ({ page }) => {
  await page.goto("./");
  await expect.poll(() => seen(page)).not.toBeNull();
  await expect(page.locator(".side-foot")).toBeVisible();
  await expect(sideRow(page)).toHaveCount(0);
});

test("an unread update shows in the sidebar until the page is opened", async ({ page }) => {
  await older(page);
  await expect(sideRow(page)).toBeVisible();
  await expect(sideRow(page).getByRole("img", { name: "New since your last visit" })).toBeVisible();
  // The collapsed rail keeps it, with its name as the tooltip.
  await page.keyboard.press("[");
  await expect(sideRow(page)).toHaveAttribute("title", "What's new");
  // Inside the rail's width: toBeVisible alone passes for a dot that is clipped away.
  await expect.poll(async () => {
    const dot = (await sideRow(page).getByRole("img", { name: "New since your last visit" }).boundingBox())!;
    const rail = (await page.locator(".side-col").boundingBox())!;
    return dot.x + dot.width <= rail.x + rail.width;
  }).toBe(true);
  await page.keyboard.press("[");
  await sideRow(page).click();
  await expect(heading(page)).toBeVisible();
  await expect(sideRow(page)).toHaveCount(0);
  await page.reload();
  await expect(heading(page)).toBeVisible();
  await expect(sideRow(page)).toHaveCount(0);
});

test("a short window scrolls the sidebar, so its last row can be reached", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 560 });
  await older(page);
  const collapse = page.locator(".side-foot").getByRole("button", { name: /Collapse/ });
  await collapse.scrollIntoViewIfNeeded();
  await expect(collapse).toBeInViewport({ ratio: 1 });
  expect((await page.locator(".side-search").boundingBox())!.height).toBeGreaterThan(30);
});

test("opening it in another tab clears the mark here", async ({ page, context }) => {
  await older(page);
  await expect(sideRow(page)).toBeVisible();
  const other = await context.newPage();
  await other.goto("whats-new");
  await expect(heading(other)).toBeVisible();
  await expect(sideRow(page)).toHaveCount(0);
});

test("on a phone More carries the dot, and nothing goes off the side", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await older(page);
  const more = page.getByRole("navigation", { name: "Sections" }).getByRole("button", { name: /^More/ });
  const dot = page.getByRole("img", { name: "New since your last visit" });
  await expect(more.getByRole("img", { name: "New since your last visit" })).toBeVisible();
  await more.tap();
  const item = page.getByRole("menu", { name: "More sections" }).getByRole("menuitem", { name: /What's new/ });
  await expect(item.getByRole("img", { name: "New since your last visit" })).toBeVisible();
  await item.tap();
  await expect(heading(page)).toBeVisible();
  await expect(dot).toHaveCount(0);
  expect((await page.getByRole("searchbox", { name: "Find a change" }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  await context.close();
});

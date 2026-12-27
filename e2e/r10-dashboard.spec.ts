/** Dashboard sizes and reorder: change a card's size and order, reload, see both kept, then reset. Layout lives in localStorage only. */
import { expect, test, type Page } from "@playwright/test";

const KEY = "gt.dashboard.layout";

// These tests drive Classic's dashboard layout (Midnight has its own, see r13-dashboard.spec.ts).
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("gt-style", "classic"));
});

async function open(page: Page) {
  await page.goto("./");
  const status = await (await page.request.get("api/auth/status")).json();
  if (status.authMode === "password" && !status.signedIn) {
    test.skip(!process.env.E2E_PASSWORD, "Instance needs a password: set E2E_PASSWORD");
    await page.getByLabel("Username").fill(process.env.E2E_USERNAME ?? "admin");
    await page.getByLabel("Password").fill(process.env.E2E_PASSWORD!);
    await page.getByRole("button", { name: "Sign in" }).click();
  }
  await page.evaluate((k) => localStorage.removeItem(k), KEY);
  await page.goto("./");
  await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  await expect(page.locator(".lower-sk")).toHaveCount(0);
}

const saved = async (page: Page) => JSON.parse((await page.evaluate((k) => localStorage.getItem(k), KEY)) ?? "null");
const titles = (page: Page) => page.locator(".home .pn .ph h2").allTextContents();

test("card size and order are kept after a reload, and reset restores them", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const before = await titles(page);
  await page.getByRole("button", { name: "Edit dashboard" }).click();
  // Quick facts starts hidden.
  await page.getByRole("button", { name: "Add chart" }).click();
  await page.getByRole("menuitem", { name: "Quick facts" }).click();
  await page.getByRole("button", { name: "Make Quick facts wide" }).click();
  await expect(page.getByRole("button", { name: "Make Quick facts wide" })).toHaveAttribute("aria-pressed", "true");
  const box = await page.locator("#dp-facts").boundingBox();
  const row = await page.locator(".grid3").first().boundingBox();
  expect(Math.abs(box!.width - row!.width)).toBeLessThan(2);
  await page.getByRole("button", { name: "Make Up next medium" }).click();
  await page.getByRole("button", { name: "Move Up next down" }).click();
  const s = await saved(page);
  expect(s.size).toEqual({ facts: "w", upnext: "m" });
  const order = s.order as string[];
  await page.getByRole("button", { name: "Done" }).click();

  await page.reload();
  await expect(page.locator(".lower-sk")).toHaveCount(0);
  expect((await saved(page)).size).toEqual({ facts: "w", upnext: "m" });
  const after = await titles(page);
  expect(after.indexOf("Recently finished")).toBeLessThan(after.indexOf("Up next"));
  expect(after).not.toEqual(before);
  expect((await saved(page)).order).toEqual(order);

  await page.getByRole("button", { name: "Edit dashboard" }).click();
  await page.getByRole("button", { name: "Reset to default" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  expect(await saved(page)).toBeNull();
  expect(await titles(page)).toEqual(before);
});

test("dragging a panel by its handle moves it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  // Quick facts starts hidden: show it in the same grid as Up next, close enough to drag between them.
  await page.evaluate((k) => localStorage.setItem(k, JSON.stringify({ v: 2, order: ["hero", "upnext", "recent", "facts", "stats"], vis: { facts: true }, size: {} })), KEY);
  await page.reload();
  await expect(page.locator(".lower-sk")).toHaveCount(0);
  await page.getByRole("button", { name: "Edit dashboard" }).click();
  const grip = page.locator("#dp-facts .dp-grip");
  await grip.scrollIntoViewIfNeeded();
  const target = page.locator("#dp-upnext");
  await target.scrollIntoViewIfNeeded();
  const g = (await grip.boundingBox())!;
  const t = (await target.boundingBox())!;
  test.skip(Math.abs(g.y - t.y) > 800, "panels too far apart for one viewport");
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await page.mouse.down();
  await page.mouse.move(t.x + 40, t.y + 60, { steps: 8 });
  await expect(page.locator('[data-drop="before"]')).toHaveCount(1);
  await page.mouse.up();
  const order = (await saved(page)).order as string[];
  expect(order.indexOf("facts")).toBe(order.indexOf("upnext") - 1);
});

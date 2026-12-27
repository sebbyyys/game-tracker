/**
 * Arrangeable dashboard: edit mode, adding the optional charts, hiding and moving panels, persistence and reset.
 * Read-only against the data: only the layout in localStorage changes.
 */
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
}

/** Titles of the panels on the page, once the numbers have loaded. */
async function panelTitles(page: Page) {
  await expect(page.locator(".lower-sk")).toHaveCount(0);
  await expect(page.locator(".home .pn .ph h2").first()).toBeVisible();
  return page.locator(".home .pn .ph h2").allTextContents();
}

test("edit, add charts, hide, reorder, persist and reset", async ({ page }) => {
  await open(page);
  const before = await panelTitles(page);
  expect(before).not.toContain("Quick facts");
  expect(before).not.toContain("Play calendar");
  await expect(page.getByRole("button", { name: "Edit dashboard" })).toBeVisible();
  await expect(page.locator(".dp-bar")).toHaveCount(0);

  // Enter edit mode: every panel gets its strip.
  await page.getByRole("button", { name: "Edit dashboard" }).click();
  await expect(page.getByRole("region", { name: "Edit dashboard" })).toBeVisible();

  // Quick facts starts hidden: add it here and hide it again further down.
  await page.getByRole("button", { name: "Add chart" }).click();
  await page.getByRole("menuitem", { name: "Quick facts" }).click();
  await expect(page.getByRole("button", { name: "Hide Quick facts" })).toBeVisible();
  // The page scrolls to the new panel; a late scroll event closes an open menu, so scroll back up and let it settle first.
  await page.waitForTimeout(1200);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);

  // Add the heatmap and started-vs-finished charts.
  await page.getByRole("button", { name: "Add chart" }).click();
  await page.getByRole("menuitem", { name: "Play calendar" }).click();
  await expect(page.getByRole("heading", { name: "Play calendar" })).toBeVisible();
  // The page scrolls to the new chart; a late scroll event closes an open menu, so scroll back up and let it settle first.
  await page.waitForTimeout(1200);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: "Add chart" }).click();
  await page.getByRole("menuitem", { name: "Started and finished per month" }).click();
  const card = page.locator(".chart-card", { has: page.getByRole("heading", { name: "Started and finished per month" }) });
  await expect(card).toBeVisible();
  // It draws bars with a legend (or the empty sentence), and a Table view when there is data.
  const table = card.getByRole("button", { name: "Table" });
  if (await table.count()) {
    await expect(card.locator(".legend")).toContainText("Started");
    await expect(card.locator(".legend")).toContainText("Finished");
    await table.click();
    await expect(card.getByRole("columnheader", { name: "Finished" })).toBeVisible();
  }

  // Hide a panel and move another down.
  await page.getByRole("button", { name: "Hide Quick facts" }).click();
  await expect(page.getByRole("heading", { name: "Quick facts" })).toHaveCount(0);
  const order = async (): Promise<string[]> => JSON.parse((await page.evaluate((k) => localStorage.getItem(k), KEY)) ?? "{}").order ?? [];
  const o0 = await order();
  await page.getByRole("button", { name: "Move Up next down" }).click();
  const o1 = await order();
  expect(o1.indexOf("upnext")).toBe(o0.indexOf("recent"));
  expect(o1.indexOf("recent")).toBe(o0.indexOf("upnext"));
  // Focus stays on the button that was used.
  await expect(page.getByRole("button", { name: "Move Up next down" })).toBeFocused();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.locator(".dp-bar")).toHaveCount(0);

  // It is all saved.
  const saved = JSON.parse((await page.evaluate((k) => localStorage.getItem(k), KEY)) ?? "null");
  expect(saved.vis).toMatchObject({ heatmap: true, startedfinished: true, facts: false });
  const shown = await panelTitles(page);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Play calendar" })).toBeVisible();
  expect(await panelTitles(page)).toEqual(shown);
  await expect(page.getByRole("heading", { name: "Quick facts" })).toHaveCount(0);

  // Reset puts everything back.
  await page.getByRole("button", { name: "Edit dashboard" }).click();
  await page.getByRole("button", { name: "Reset to default" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBeNull();
  expect(await panelTitles(page)).toEqual(before);
});

test("a broken saved layout falls back to the default", async ({ page }) => {
  await open(page);
  const before = await panelTitles(page);
  await page.evaluate((k) => localStorage.setItem(k, "{not json"), KEY);
  await page.reload();
  expect(await panelTitles(page)).toEqual(before);
  await page.evaluate((k) => localStorage.setItem(k, JSON.stringify({ order: ["nope", "facts", 3], vis: { nope: true, facts: "x" }, v: 2 })), KEY);
  await page.reload();
  expect((await panelTitles(page)).sort()).toEqual([...before].sort());
});

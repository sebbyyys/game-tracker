/** Ticking rows must not change a row's size (the row class once collided with the global .sel select style). Read-only. */
import { expect, test, type Page } from "@playwright/test";
import { startSelecting } from "./backlog-helpers.ts";

async function open(page: Page, path: string) {
  await page.goto("./");
  const status = await (await page.request.get("api/auth/status")).json();
  if (status.authMode === "password" && !status.signedIn) {
    test.skip(!process.env.E2E_PASSWORD, "Instance needs a password: set E2E_PASSWORD");
    await page.getByLabel("Username").fill(process.env.E2E_USERNAME ?? "admin");
    await page.getByLabel("Password").fill(process.env.E2E_PASSWORD!);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  }
  await page.goto(path);
  await expect(page.getByRole("table")).toBeVisible();
}

for (const path of ["backlog", "wishlist", "completed"]) {
  test(`${path}: selected rows keep their size`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, path);
    await page.evaluate((p) => localStorage.setItem(`gt.${p}.view`, "table"), path);
    await page.goto(path);
    const rows = page.locator("table.sheet tbody tr[data-id]");
    await expect(rows.nth(2)).toBeVisible();
    const box = async (i: number) => (await rows.nth(i).boundingBox())!;
    if (path === "backlog") await startSelecting(page);
    const before = await box(1);
    await rows.nth(0).locator("input[type=checkbox]").check();
    await expect(rows.nth(0)).toHaveAttribute("aria-selected", "true");
    await rows.nth(1).locator("input[type=checkbox]").check();
    const [a, b, c] = [await box(0), await box(1), await box(2)];
    expect(a.width).toBeCloseTo(c.width, 0);
    expect(b.width).toBeCloseTo(c.width, 0);
    expect(a.height).toBeGreaterThanOrEqual(40);
    expect(b.height).toBeCloseTo(before.height, 0);
    await page.locator("table.sheet thead input[type=checkbox]").first().check();
    const d = await box(0);
    expect(d.width).toBeCloseTo(c.width, 0);
    expect(d.height).toBeGreaterThanOrEqual(40);
    await page.keyboard.press("Escape");
  });
}

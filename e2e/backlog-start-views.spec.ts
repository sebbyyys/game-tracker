import { expect, test } from "@playwright/test";

test("start playing from a row, by key, and saved views", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/backlog");
  await page.locator("tbody tr").first().waitFor();
  const row = page.locator("tbody tr[data-id]").first();
  await row.hover();
  await row.getByRole("button", { name: /^Start playing / }).click();
  await expect(page.getByRole("dialog", { name: "Start playing" })).toBeVisible();
  await page.screenshot({ path: "/tmp/claude-1000/s/438249298496/scratchpad/wave/backlog/start-dialog.png" });
  await page.getByRole("dialog").getByRole("button", { name: "Start playing" }).click();
  await page.getByRole("button", { name: "Undo" }).first().click();

  // key P on the keyboard row
  await page.locator(".bl-table .tw").focus();
  await page.keyboard.press("j");
  await page.keyboard.press("p");
  await expect(page.getByRole("dialog", { name: "Start playing" })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();

  // saved views
  await page.getByRole("button", { name: "Wishlist only" }).click();
  await page.getByRole("button", { name: /^Views/ }).click();
  await page.getByRole("menuitem", { name: "Save current view…" }).click();
  await page.getByLabel("Name").fill("My wishlist");
  await page.getByRole("button", { name: "Save view" }).click();
  await page.getByRole("button", { name: "Owned", exact: false }).first().click();
  await page.getByRole("button", { name: /^Views/ }).click();
  await page.getByRole("menuitem", { name: "My wishlist" }).click();
  await expect(page.getByRole("button", { name: /^Wishlist only/ })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: /^Views/ }).click();
  await page.getByRole("menuitem", { name: "Rename or delete views…" }).click();
  await page.getByRole("button", { name: "Delete view My wishlist" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: /^Owned/ }).click();
});

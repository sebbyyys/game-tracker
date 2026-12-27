import { expect, test } from "@playwright/test";
import { openFilters, openView } from "./backlog-helpers.ts";

test("start playing from a row, by key, and saved views", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  // A made-up game, searched for, so it is the only row in the table.
  const headers = { "x-gt-client": "1" };
  const title = `Zz e2e start ${Date.now()}`;
  const made = await page.request.post("api/games", { headers, data: { title, owned: true, platform: "PC" } });
  expect(made.ok()).toBeTruthy();
  const id = ((await made.json()) as { result: { id: number } }).result.id;
  try {
    await page.goto("/backlog");
    await page.getByRole("searchbox", { name: "Search backlog titles" }).fill(title);
    const row = page.locator("tbody tr[data-id]").filter({ hasText: title });
    await row.hover();
    await row.getByRole("button", { name: /^Start playing / }).click();
    await expect(page.getByRole("dialog", { name: "Start playing" })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("start-dialog.png") });
    await page.getByRole("dialog").getByRole("button", { name: "Start playing" }).click();
    await page.getByRole("button", { name: "Undo" }).first().click();
    await expect(row).toBeVisible();

    // key P on the keyboard row
    await page.locator(".bl-table .tw").focus();
    await page.keyboard.press("j");
    await page.keyboard.press("p");
    await expect(page.getByRole("dialog", { name: "Start playing" })).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();

    // saved views
    const scope = (await openFilters(page)).getByRole("group", { name: "Show owned or wishlist games" });
    await scope.getByRole("button", { name: /^All/ }).click();
    await (await openView(page)).getByRole("button", { name: "Save this view…" }).click();
    await page.getByLabel("Name").fill("My list");
    await page.getByRole("button", { name: "Save view" }).click();
    await (await openFilters(page)).getByRole("button", { name: /^Owned/ }).click();
    await page.getByRole("group", { name: "Saved views" }).getByRole("button", { name: "My list", exact: true }).click();
    await expect(scope.getByRole("button", { name: /^All/ })).toHaveAttribute("aria-pressed", "true");
    await (await openView(page)).getByRole("button", { name: "Rename or delete views…" }).click();
    await page.getByRole("button", { name: "Delete view My list" }).click();
    await expect(page.locator(".toast", { hasText: 'Deleted view "My list".' })).toBeVisible();
    await (await openFilters(page)).getByRole("button", { name: /^Owned/ }).click();
  } finally {
    await page.request.delete(`api/games/${id}`, { headers });
  }
});

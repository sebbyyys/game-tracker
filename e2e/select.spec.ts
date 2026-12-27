/**
 * The app-styled Select (replaces the native select list): the Backlog sort control by click and by keyboard, and the Type select in
 * Add game (opens inside the dialog, type-ahead, Escape closes the list only). Nothing is saved: the dialog is cancelled.
 */
import { expect, test } from "@playwright/test";
import { openView } from "./backlog-helpers.ts";

test.use({ viewport: { width: 1440, height: 900 } });

const cardTitles = (page: import("@playwright/test").Page, n = 8) => page.locator(".gl-card .gl-t .t").evaluateAll((els, n) => els.slice(0, n).map((e) => e.textContent ?? ""), n);

test("backlog sort control: opens by click and by keyboard, picks, applies and survives a reload", async ({ page }) => {
  await page.goto("./");
  await page.evaluate(() => localStorage.setItem("gt.backlog.view", "gallery"));
  await page.goto("backlog");
  // On the Backlog "Sort by" is in the View menu.
  const sort = page.getByRole("combobox", { name: "Sort by" });
  const list = page.getByRole("listbox");
  await expect(page.locator(".gl-card").first()).toBeVisible();
  const menu = await openView(page);
  await expect(sort).toHaveAttribute("aria-haspopup", "listbox");
  await expect(sort).toHaveAttribute("aria-expanded", "false");
  await expect(list).toHaveCount(0);

  // Click opens, the current value is marked, Escape closes.
  await sort.click();
  await expect(list).toBeVisible();
  await expect(sort).toHaveAttribute("aria-expanded", "true");
  await expect(list.getByRole("option", { selected: true })).toHaveText(await sort.innerText());
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);

  // Click picks.
  await sort.click();
  await list.getByRole("option", { name: "Title", exact: true }).click();
  await expect(list).toHaveCount(0);
  await expect(sort).toContainText("Title");
  await expect(page.getByRole("button", { name: "Sorted ascending, switch to descending" })).toBeVisible();
  const asc = await cardTitles(page);
  expect(asc).toEqual([...asc].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())));

  // Outside click closes.
  await sort.click();
  await expect(list).toBeVisible();
  // A label in the menu around it, not a fixed point: only the list closes.
  await menu.getByText("Show as", { exact: true }).click();
  await expect(list).toHaveCount(0);
  await expect(menu).toBeVisible();

  // Keyboard: ArrowDown opens on the current row, ArrowUp moves, Enter picks (back to the default order).
  await sort.focus();
  await page.keyboard.press("ArrowDown");
  await expect(list).toBeVisible();
  await expect(sort).toHaveAttribute("aria-activedescendant", /.+/);
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  await expect(list).toHaveCount(0);
  await expect(sort).toContainText("Next");
  await expect(page.getByRole("button", { name: /^Sorted (ascending|descending)/ })).toHaveCount(0);

  // Type-ahead while open, Enter picks.
  await page.keyboard.press("Enter");
  await expect(list).toBeVisible();
  await page.keyboard.type("ti");
  await page.keyboard.press("Enter");
  await expect(sort).toContainText("Title");

  // The view choice survives a reload (the sort itself is per visit, as before).
  await page.reload();
  await expect(page.locator(".gl-card").first()).toBeVisible();
  await openView(page);
  await expect(page.getByRole("combobox", { name: "Sort by" })).toBeVisible();
});

test("add game: the Type select opens inside the dialog, picks by type-ahead, Escape keeps the dialog", async ({ page }) => {
  await page.goto("backlog?add=1");
  const dlg = page.getByRole("dialog", { name: "Add game" });
  await expect(dlg).toBeVisible();
  await dlg.getByRole("button", { name: "Enter details by hand" }).click();
  const type = dlg.getByRole("combobox", { name: "Type" });
  const list = page.getByRole("listbox");
  await expect(type).toHaveAttribute("role", "combobox");
  await expect(type).toContainText("Game");

  await type.click();
  await expect(list).toBeVisible();
  // The list sits above the Add game panel and can be clicked.
  await expect(list.getByRole("option")).toHaveText(["Game", "DLC"]);
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(dlg).toBeVisible();

  await type.focus();
  await page.keyboard.press("Enter");
  await expect(list).toBeVisible();
  await page.keyboard.type("d");
  await expect(type).toHaveAttribute("aria-activedescendant", /.+/);
  await page.keyboard.press("Enter");
  await expect(list).toHaveCount(0);
  await expect(type).toContainText("DLC");
  await expect(dlg).toBeVisible();

  // A mouse pick inside the dialog works too.
  await type.click();
  await list.getByRole("option", { name: "Game", exact: true }).click();
  await expect(type).toContainText("Game");

  // Nothing is created: cancel.
  await dlg.getByRole("button", { name: "Cancel" }).click();
  await expect(dlg).toBeHidden();
});

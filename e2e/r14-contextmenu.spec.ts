/**
 * Round 14: the app-wide right-click menu. Right-click a backlog row, Start playing from it (then Undo), Esc and Shift+F10,
 * Shift+right-click keeps the browser's menu, and a multi-select delete through the menu is undone from the toast.
 * Everything changed is undone, so dev counts end where they began. No dev game ids are assumed.
 */
import { expect, test, type Page } from "@playwright/test";
import { startSelecting } from "./backlog-helpers.ts";

test.use({ viewport: { width: 1440, height: 900 } });
test.describe.configure({ mode: "serial" });

const counts = async (page: Page) => (await (await page.request.get("api/counts")).json()) as Record<string, number>;
const menu = (page: Page) => page.getByRole("menu", { name: /^Actions for / });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("gt-style", "classic"));
  await page.goto("backlog");
  await page.locator("tbody tr[data-game-id]").first().waitFor();
});

test("right-click a backlog row, Start playing, then Undo", async ({ page }) => {
  const before = await counts(page);
  const row = page.locator("tbody tr[data-game-id]").first();
  await row.click({ button: "right", position: { x: 40, y: 12 } });
  await expect(menu(page)).toBeVisible();
  for (const n of ["Open details", "Edit…", "Start playing", "Move to", "Go for achievements…", "Copy title", "Delete…"]) {
    await expect(menu(page).getByRole("menuitem", { name: n })).toBeVisible();
  }
  await menu(page).getByRole("menuitem", { name: "Start playing" }).click();
  const dlg = page.getByRole("dialog", { name: "Start playing" });
  await expect(dlg).toBeVisible();
  await dlg.getByRole("button", { name: "Start playing" }).click();
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect.poll(async () => (await counts(page)).playing).toBe(before.playing);
  await expect.poll(async () => (await counts(page)).backlog).toBe(before.backlog);
});

test("Move to submenu opens with the arrow keys and Esc closes level by level", async ({ page }) => {
  await page.locator("tbody tr[data-game-id]").first().click({ button: "right", position: { x: 40, y: 12 } });
  await expect(menu(page)).toBeVisible();
  await menu(page).getByRole("menuitem", { name: "Move to" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(menu(page).getByRole("menuitemradio", { name: "Now playing" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu(page).getByRole("menuitemradio", { name: "Now playing" })).toBeHidden();
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeHidden();
});

test("Shift+F10 opens the menu for the focused row and Esc returns focus", async ({ page }) => {
  // The row's first control: checkboxes only show after View, then Select.
  const btn = page.locator("tbody tr[data-game-id]").first().getByRole("button").first();
  await btn.focus();
  await page.keyboard.press("Shift+F10");
  await expect(menu(page)).toBeVisible();
  await expect(menu(page).getByRole("menuitem", { name: "Open details" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeHidden();
  await expect(btn).toBeFocused();
});

test("Shift+right-click keeps the browser menu", async ({ page }) => {
  await page.locator("tbody tr[data-game-id]").first().click({ button: "right", modifiers: ["Shift"], position: { x: 40, y: 12 } });
  await expect(menu(page)).toHaveCount(0);
});

test("right-click on the page background offers Add game", async ({ page }) => {
  // The bar above the table is page background (no row, control or heading under the pointer).
  await page.locator(".bl-bar").dispatchEvent("contextmenu", { clientX: 700, clientY: 120, bubbles: true, cancelable: true });
  await expect(menu(page)).toBeVisible();
  await menu(page).getByRole("menuitem", { name: "Add game…" }).click();
  await expect(page.getByRole("dialog", { name: "Add game" })).toBeVisible();
});

test("multi-select: Delete from the menu acts on the selection, then Undo restores it", async ({ page }) => {
  const before = await counts(page);
  const rows = page.locator("tbody tr[data-game-id]");
  await startSelecting(page);
  await rows.nth(0).getByRole("checkbox").check();
  await rows.nth(1).getByRole("checkbox").check();
  await rows.nth(0).click({ button: "right", position: { x: 40, y: 12 } });
  await expect(menu(page).getByText("2 games", { exact: true })).toBeVisible();
  await menu(page).getByRole("menuitem", { name: "Delete 2 games…" }).click();
  const dlg = page.getByRole("dialog", { name: "Delete 2 games?" });
  await expect(dlg).toBeVisible();
  await dlg.getByRole("button", { name: "Delete" }).click();
  await expect.poll(async () => (await counts(page)).backlog).toBe(before.backlog! - 2);
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect.poll(async () => (await counts(page)).backlog).toBe(before.backlog);
});

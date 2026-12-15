/**
 * The Platform combobox (Add game dialog, drawer Details): click opens the whole list, typing filters, the keyboard picks,
 * free text is kept, Escape closes the list but not the dialog. Nothing is saved: dialogs are cancelled, the drawer is left unchanged.
 */
import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });

test("Add game: platform list opens, filters, picks by keyboard, keeps custom text", async ({ page }) => {
  await page.goto("backlog?add=1");
  const dlg = page.getByRole("dialog", { name: "Add game" });
  await expect(dlg).toBeVisible();
  await dlg.getByRole("button", { name: "Enter details by hand" }).click();
  const plat = dlg.getByLabel("Platform");
  const list = page.getByRole("listbox", { name: "Options" });
  await expect(plat).toHaveAttribute("role", "combobox");
  await expect(list).toHaveCount(0);

  await plat.click();
  await expect(list).toBeVisible();
  await expect(plat).toHaveAttribute("aria-expanded", "true");
  const count = await list.getByRole("option").count();
  expect(count).toBeGreaterThan(3);

  // Escape closes the list only.
  await plat.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(dlg).toBeVisible();

  // Chevron opens it too; keyboard picks.
  await dlg.getByRole("button", { name: "Show options" }).click();
  await expect(list).toBeVisible();
  await plat.press("ArrowDown");
  await expect(plat).toHaveAttribute("aria-activedescendant", /.+/);
  await plat.fill("lin");
  await expect(list.getByRole("option")).toHaveCount(1);
  await plat.press("ArrowDown");
  await plat.press("Enter");
  await expect(plat).toHaveValue("Linux");
  await expect(list).toHaveCount(0);
  await expect(dlg).toBeVisible();

  // Reopening shows everything and marks the current value.
  await plat.click();
  await expect(list.getByRole("option")).toHaveCount(count);
  await expect(list.getByRole("option", { name: "Linux" })).toHaveAttribute("aria-selected", "true");
  await dlg.getByLabel("Title").click(); // outside click closes the list
  await expect(list).toHaveCount(0);

  // Free text is kept (Tab closes the list).
  await plat.fill("Amiga 500");
  await expect(list.getByRole("option")).toHaveCount(0);
  await plat.press("Tab");
  await expect(plat).toHaveValue("Amiga 500");
  await expect(list).toHaveCount(0);

  // Pick with the mouse.
  await plat.click();
  await list.getByRole("option", { name: "Windows" }).click();
  await expect(plat).toHaveValue("Windows");

  await dlg.getByRole("button", { name: "Cancel" }).click();
  await expect(dlg).toBeHidden();
});

test("Drawer Details: platform list opens", async ({ page }) => {
  const games = await (await page.request.get("api/games?status=backlog&limit=1")).json();
  const g = games[0] ?? games.items?.[0];
  await page.goto(`backlog?game=${g.id}`);
  const drawer = page.getByRole("dialog").last();
  await drawer.getByRole("tab", { name: "Details" }).click();
  const plat = drawer.getByLabel("Platform");
  await plat.click();
  const list = page.getByRole("listbox", { name: "Options" });
  await expect(list).toBeVisible();
  await plat.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(plat).toBeVisible();
  await expect(plat).toHaveValue(g.platform ?? "");
});

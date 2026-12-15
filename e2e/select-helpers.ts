import { expect, type Locator, type Page } from "@playwright/test";

/** Open an app-styled Select (the old `selectOption`): click the field, click the option with this label. */
export async function pickOption(page: Page, field: Locator, option: string | RegExp) {
  await field.click();
  const list = page.getByRole("listbox");
  await expect(list).toBeVisible();
  await list.getByRole("option", { name: option, exact: typeof option === "string" }).click();
  await expect(list).toHaveCount(0);
}

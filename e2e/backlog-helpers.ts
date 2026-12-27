import { expect, type Page } from "@playwright/test";

/** Opens the Backlog's View menu (a sheet on a phone) and gives it back. */
export async function openView(page: Page) {
  await page.getByRole("button", { name: "View", exact: true }).click();
  const menu = page.getByRole("dialog", { name: /^View( options)?$/ });
  await expect(menu).toBeVisible();
  return menu;
}

/** Opens the Backlog's filters (a panel under the bar, a sheet on a phone) and gives them back. */
export async function openFilters(page: Page) {
  const panel = page.getByRole("region", { name: "Filters", exact: true }).or(page.getByRole("dialog", { name: "Filters", exact: true }));
  if (!(await panel.isVisible())) await page.getByRole("button", { name: /^Filters( \(\d+\))?$/ }).click();
  await expect(panel).toBeVisible();
  return panel;
}

/** Row and card checkboxes come with View, then Select. */
export async function startSelecting(page: Page) {
  await (await openView(page)).getByRole("button", { name: "Select", exact: true }).click();
}

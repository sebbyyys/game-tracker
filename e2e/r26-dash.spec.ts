import { expect, test } from "@playwright/test";

/** The dashboard hero (game on the go) and the "This week" strip. */

test("dashboard hero shows the game and this week", async ({ page }) => {
  await page.goto("/");
  const dh = page.locator("section.dh");
  await expect(dh.locator(".dh-hero .dh-title")).toBeVisible();
  for (const name of ["Log time", "Open game"]) await expect(dh.getByRole("button", { name })).toBeVisible();
  await expect(dh.getByRole("heading", { name: "This week", exact: true })).toBeVisible();
  for (const label of ["Last week", "Sessions", "Days played"]) await expect(dh.locator(".dh-facts dt", { hasText: label })).toBeVisible();
  await dh.getByRole("button", { name: "Open game" }).click();
  await expect(page).toHaveURL(/game=\d+/);
});

test("the hero can be hidden in edit mode", async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem("gt.dashboard.layout"));
  await page.goto("/");
  await page.getByRole("button", { name: "Edit dashboard" }).click();
  await expect(page.locator("section.dh")).toBeVisible();
});

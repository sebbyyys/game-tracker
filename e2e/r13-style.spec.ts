/** Round 13: the Midnight / Classic style axis (data-style on <html>), independent of the dark / light theme. */
import { expect, test, type Page } from "@playwright/test";

const html = (page: Page) => page.locator("html");
const bodyFont = (page: Page) => page.evaluate(() => getComputedStyle(document.body).fontFamily);

test.describe("style switch", () => {
  test("a fresh browser gets Classic; choosing Midnight switches the UI font to Geist", async ({ page }) => {
    await page.goto("/settings");
    await expect(html(page)).toHaveAttribute("data-style", "classic");
    expect(await bodyFont(page)).toContain("Schibsted");
    await page.getByRole("radiogroup", { name: "Style" }).getByRole("radio", { name: "Midnight" }).check();
    await expect(html(page)).toHaveAttribute("data-style", "midnight");
    expect(await bodyFont(page)).toContain("Geist");
  });

  test("choosing Classic in Settings applies at once and survives a reload", async ({ page }) => {
    await page.goto("/settings");
    const group = page.getByRole("radiogroup", { name: "Style" });
    // A radio only reports a change, so leave Classic first.
    await group.getByRole("radio", { name: "Midnight" }).check();
    await group.getByRole("radio", { name: "Classic" }).check();
    await expect(html(page)).toHaveAttribute("data-style", "classic");
    await expect(group.getByRole("radio", { name: "Classic" })).toBeChecked();
    expect(await bodyFont(page)).toContain("Schibsted");
    expect(await page.evaluate(() => localStorage.getItem("gt-style"))).toBe("classic");

    await page.reload();
    await expect(html(page)).toHaveAttribute("data-style", "classic");
    await expect(page.getByRole("radiogroup", { name: "Style" }).getByRole("radio", { name: "Classic" })).toBeChecked();

    await page.getByRole("radiogroup", { name: "Style" }).getByRole("radio", { name: "Midnight" }).check();
    await expect(html(page)).toHaveAttribute("data-style", "midnight");
    await page.reload();
    await expect(html(page)).toHaveAttribute("data-style", "midnight");
  });

  test("style and theme are independent, and the theme-color meta follows both", async ({ page }) => {
    await page.goto("/settings");
    const meta = page.locator('meta[name="theme-color"]');
    await page.getByRole("radiogroup", { name: "Style" }).getByRole("radio", { name: "Midnight" }).check();
    await page.getByRole("group", { name: "Theme" }).getByRole("button", { name: "Light" }).click();
    await expect(html(page)).toHaveAttribute("data-theme", "light");
    await expect(html(page)).toHaveAttribute("data-style", "midnight");
    await expect(meta).toHaveAttribute("content", "#F6F6FA");
    await page.getByRole("radiogroup", { name: "Style" }).getByRole("radio", { name: "Classic" }).check();
    await expect(html(page)).toHaveAttribute("data-theme", "light");
    await expect(meta).toHaveAttribute("content", "#F7F7F7");
    await page.getByRole("group", { name: "Theme" }).getByRole("button", { name: "Dark" }).click();
    await expect(meta).toHaveAttribute("content", "#0B0B0B");
  });

  test("Classic can be chosen up front with ?style=classic and keeps its own look", async ({ page }) => {
    await page.goto("/backlog?style=classic");
    await expect(html(page)).toHaveAttribute("data-style", "classic");
    const radius = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--r-panel").trim());
    expect(radius).toBe("12px");
    await page.goto("/backlog?style=midnight");
    const mid = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--r-panel").trim());
    expect(mid).toBe("18px");
  });
});

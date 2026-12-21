import { expect, test } from "@playwright/test";

test("wrapped story: step through with the keys, then close to the page", async ({ page }) => {
  await page.goto("wrapped");
  const story = page.getByRole("dialog");
  await expect(story).toBeVisible();
  await expect(story.locator(".ws-card")).toHaveAttribute("data-card", "intro");
  await page.keyboard.press("ArrowRight");
  await expect(story.locator(".ws-card")).not.toHaveAttribute("data-card", "intro");
  await page.keyboard.press("ArrowLeft");
  await expect(story.locator(".ws-card")).toHaveAttribute("data-card", "intro");
  await story.locator(".ws-hit.r").click({ position: { x: 20, y: 200 } });
  await expect(story.locator(".ws-card")).not.toHaveAttribute("data-card", "intro");
  await page.keyboard.press("Escape");
  await expect(story).toBeHidden();
  await expect(page.getByRole("button", { name: "Play the story" })).toBeVisible();
});

test("wrapped story: auto-play toggles and advances with the progress bar", async ({ page }) => {
  await page.goto("wrapped");
  const story = page.getByRole("dialog");
  await expect(story.locator(".ws-card")).toHaveAttribute("data-card", "intro");
  const toggle = story.getByRole("button", { name: "Auto-play" });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect(story.getByRole("button", { name: "Pause auto-play" })).toHaveAttribute("aria-pressed", "true");
  await expect(story.locator(".ws-dots i.run")).toHaveCount(1);
  await story.getByRole("button", { name: "Pause auto-play" }).click();
  await expect(story.locator(".ws-dots i.run")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.evaluate(() => localStorage.removeItem("gt-wrapped-auto"));
});

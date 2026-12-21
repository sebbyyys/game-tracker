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

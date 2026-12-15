/** The import template downloads as a real .xlsx. Nothing is imported. */
import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

test("downloads the Excel template and the CSV templates", async ({ page }) => {
  await page.goto("/settings#import");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download Excel template" }).click()]);
  expect(dl.suggestedFilename()).toBe("game-tracker-import-template.xlsx");
  const bytes = await readFile(await dl.path());
  expect(bytes.length).toBeGreaterThan(1000);
  expect(bytes.subarray(0, 2).toString()).toBe("PK");

  const [csv] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Now Playing", exact: true }).click()]);
  expect(csv.suggestedFilename()).toBe("game-tracker-template-now-playing.csv");
});

/** Backup restore test: "Test latest backup now" runs a trial restore that changes nothing, and Settings shows the result. */
import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });
const H = { "x-gt-client": "e2e" };

test("Test latest backup now passes and leaves the counts alone", async ({ page }) => {
  const counts = async () => (await (await page.request.get("api/counts")).json()) as Record<string, number>;
  const before = await counts();
  expect((await page.request.post("api/backups/run", { headers: H })).ok()).toBeTruthy();
  await page.goto("settings#backup");
  await page.getByRole("button", { name: "Test latest backup now" }).click();
  await expect(page.locator(".toasts")).toContainText("restores correctly");
  await expect(page.locator("#backup .st-check")).toContainText("Last restore test: passed");
  expect(await counts()).toEqual(before);
  // The activity log must not have gained a restore entry: the trial restore is rolled back.
  const act = (await (await page.request.get("api/activity", { params: { limit: "5" } })).json()).items as { action: string }[];
  expect(act.some((a) => a.action === "backup.restore")).toBe(false);
});

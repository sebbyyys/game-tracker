/**
 * The dashboard's goals, in the week card and in the goal panel: edit the yearly goal in place, add and remove a
 * week-hours goal. Restores the settings afterwards.
 */
import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });
const H = { "x-gt-client": "e2e" };

for (const where of ["week card", "goal panel"] as const)
test(`edit the yearly goal and add and remove a week-hours goal (${where})`, async ({ page }) => {
  const before = await (await page.request.get("api/settings")).json();
  try {
    // The goal sits in the week card unless the Yearly goal panel is added.
    if (where === "goal panel") await page.addInitScript(() => localStorage.setItem("gt.dashboard.layout", JSON.stringify({ v: 2, order: [], vis: { goal: true }, size: {} })));
    await page.goto("./");
    const panel = page.locator(where === "goal panel" ? ".goal-panel" : ".dh-week");
    const count = panel.locator(where === "goal panel" ? ".goal-fig .of" : ".dh-goal-head");
    await expect(count).toContainText(`of ${before.yearlyGoal} finished`);
    await panel.getByRole("button", { name: "Edit goals" }).click();
    const menu = page.getByRole("menu", { name: "Edit goals" });
    const year = menu.getByLabel(/goal \(games finished\)/);
    await year.fill("47");
    await year.press("Enter");
    await expect(count).toContainText("of 47 finished");
    await expect.poll(async () => (await (await page.request.get("api/settings")).json()).yearlyGoal).toBe(47);

    await menu.getByRole("button", { name: "Hours this week" }).click();
    await expect(panel.getByRole("progressbar", { name: "Hours this week" })).toBeVisible();
    await expect(menu.getByRole("spinbutton", { name: "Hours this week" })).toHaveValue("5");
    await menu.getByRole("spinbutton", { name: "Hours this week" }).fill("8");
    await menu.getByRole("spinbutton", { name: "Hours this week" }).press("Enter");
    await expect(panel.locator('[data-kind="weekHours"]')).toContainText("of 8 hours");
    await expect.poll(async () => (await (await page.request.get("api/settings")).json()).goals.weekHours).toBe(8);

    await menu.getByRole("button", { name: /Turn off hours this week/i }).click();
    await expect(panel.getByRole("progressbar", { name: "Hours this week" })).toHaveCount(0);
    await expect.poll(async () => (await (await page.request.get("api/settings")).json()).goals.weekHours ?? null).toBeNull();
  } finally {
    await page.request.put("api/settings", { headers: H, data: { yearlyGoal: before.yearlyGoal, goals: { weekHours: before.goals?.weekHours ?? null } } });
  }
});

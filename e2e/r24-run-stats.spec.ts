/** Runs tab: run header card (dates, hours over days) and the run stats row. Makes its own game and undoes everything. */
import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });
const H = { "x-gt-client": "e2e" };

test("a run shows its header card and stats from its sessions", async ({ page }) => {
  const title = `E2E run stats ${Date.now()}`;
  const created = await (await page.request.post("api/games", { headers: H, data: { title } })).json();
  const id = created.result.id as number;
  try {
    const start = await (await page.request.post(`api/games/${id}/start`, { headers: H, data: { target: "Main", startedOn: "2026-11-01" } })).json();
    const ptId = start.result.playthrough.id as number;
    for (const [playedOn, duration] of [["2026-11-01", "1h"], ["2026-11-02", "2h"], ["2026-11-03", "30m"], ["2026-11-10", "1h 30m"]]) {
      await page.request.post(`api/playthroughs/${ptId}/sessions`, { headers: H, data: { duration, playedOn } });
    }
    await page.goto(`playing?game=${id}`);
    await page.getByRole("tab", { name: "Runs" }).click();
    const run = page.getByRole("tabpanel").getByRole("region", { name: "Run 1" });
    await expect(run).toContainText("Playing");
    await expect(run).toContainText("5h 00m over");
    const stat = (k: string) => run.locator(".rn-stat", { hasText: k }).locator("dd");
    await expect(stat("Days played")).toHaveText("4");
    await expect(stat("Sessions")).toHaveText("4");
    await expect(stat("Longest session")).toHaveText("2h 00m");
    await expect(stat("Longest streak")).toHaveText("3 days");
    await expect(run.locator(".rn-stat", { hasText: "Since last played" })).toBeVisible();
  } finally {
    const list = (await (await page.request.get("api/activity", { params: { limit: "60" } })).json()).items as { id: number; action: string; undoneAt: string | null; summary: string }[];
    for (const a of list) if (a.action !== "undo" && !a.undoneAt && a.summary.includes(title)) await page.request.post(`api/activity/${a.id}/undo`, { headers: H });
  }
});

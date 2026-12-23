/** Pace graph in the Runs tab: it agrees with the Overview's pace and finish date, and ended, held and undated runs. Makes its own games and undoes everything. */
import { expect, test, type Page } from "@playwright/test";
import { setProgress } from "./progress-helpers.ts";

test.use({ viewport: { width: 1440, height: 900 } });
const H = { "x-gt-client": "e2e" };

// The graph's estimate and the finish date are progress towards game length, which is off by default.
let progressBefore = false;
test.beforeEach(async ({ page }) => {
  progressBefore = await setProgress(page, true);
});
test.afterEach(async ({ page }) => {
  await setProgress(page, progressBefore);
});

/** yyyy-mm-dd, `n` days before the server's today. */
async function daysAgo(page: Page) {
  const { today } = (await (await page.request.get("api/views/playing")).json()) as { today: string };
  return (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
}

async function makeRun(page: Page, title: string, hltbMain: string | null, days: [number, string][]) {
  const ago = await daysAgo(page);
  const created = await (await page.request.post("api/games", { headers: H, data: { title, ...(hltbMain ? { hltbMain } : {}) } })).json();
  const id = created.result.id as number;
  const start = await (await page.request.post(`api/games/${id}/start`, { headers: H, data: { target: "Main", startedOn: ago(20) } })).json();
  const ptId = start.result.playthrough.id as number;
  for (const [n, duration] of days) await page.request.post(`api/playthroughs/${ptId}/sessions`, { headers: H, data: { duration, playedOn: ago(n) } });
  return { id, ptId };
}

async function cleanup(page: Page, title: string) {
  const list = (await (await page.request.get("api/activity", { params: { limit: "80" } })).json()).items as { id: number; action: string; undoneAt: string | null; summary: string }[];
  for (const a of list) if (a.action !== "undo" && !a.undoneAt && a.summary.includes(title)) await page.request.post(`api/activity/${a.id}/undo`, { headers: H });
}

async function openRuns(page: Page, id: number) {
  await page.goto(`playing?game=${id}`);
  await page.getByRole("tab", { name: "Runs" }).click();
  return page.getByRole("tabpanel");
}

const DAYS: [number, string][] = [[18, "1h"], [10, "2h"], [10, "30m"], [3, "1h 30m"]];

test("a run being played: same pace and finish as the overview, readout, table, and it fits a phone", async ({ page }) => {
  const title = `E2E pace ${Date.now()}`;
  const { id, ptId } = await makeRun(page, title, "26h", DAYS);
  try {
    await page.request.patch(`api/playthroughs/${ptId}`, { headers: H, data: { played: "19h" } });
    await page.goto(`playing?game=${id}`);
    const fact = (k: string) => page.locator(".dw-fact", { hasText: k }).locator("dd");
    const weekly = await fact("Pace per week").innerText();
    const finish = new Date(await fact("Estimated finish").innerText()).toLocaleDateString("en-GB", { day: "numeric", month: "long" });

    await page.getByRole("tab", { name: "Runs" }).click();
    const pace = page.getByRole("group", { name: "Pace of Run 1" });
    await expect(pace).toContainText(`At ${weekly} a week you'd finish around ${finish}.`);
    await expect(pace).toContainText("14h isn't dated, so the line starts there.");
    await expect(pace.getByText("Main, 26h", { exact: true })).toBeVisible();
    await expect(pace.getByRole("list", { name: "Lines in the graph" })).toContainText("Estimate");
    // The run's own weekly figure is the same pace, undated time included.
    const stat = page.getByRole("region", { name: "Run 1" }).locator(".rn-stat", { hasText: "Hours per week" }).locator("dd");
    await expect(stat).toHaveText(weekly);

    const graph = pace.getByRole("group", { name: /^Pace graph/ });
    await graph.focus();
    await page.keyboard.press("End");
    await expect(pace.locator(".wl-tip")).toContainText("estimate");
    await expect(pace.locator(".wl-tip")).toContainText("100% of Main");
    await page.keyboard.press("ArrowLeft");
    await expect(pace.locator(".wl-tip")).toContainText("19h 00m");
    await page.keyboard.press("Escape");
    await expect(pace.locator(".wl-tip")).toHaveCount(0);
    await expect(graph).toBeVisible(); // Escape closed the readout, not the drawer.

    await pace.getByRole("button", { name: "Table" }).click();
    const table = pace.getByRole("region", { name: "Pace table" });
    await expect(table).toContainText("Target: Main, 26h");
    await expect(table.locator("tbody tr").first()).toContainText("Estimate");
    await expect(table.locator("tbody tr").filter({ hasText: "2h 30m" })).toContainText("17h 30m");

    await page.setViewportSize({ width: 390, height: 844 });
    for (const view of ["Table", "Graph"]) {
      await pace.getByRole("button", { name: view }).click();
      const wide = await page.locator(".dw-scroll").evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(wide).toBeLessThanOrEqual(0);
    }
    const table2 = await pace.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(table2).toBeLessThanOrEqual(0);
  } finally {
    await cleanup(page, title);
  }
});

test("a finished run shows where it ended, and the graph moves between runs", async ({ page }) => {
  const title = `E2E pace ended ${Date.now()}`;
  const { id } = await makeRun(page, title, "26h", DAYS);
  try {
    await page.request.post(`api/games/${id}/complete`, { headers: H, data: { score: 8 } });
    let panel = await openRuns(page, id);
    const first = () => panel.getByRole("group", { name: "Pace of Run 1" });
    await expect(first()).toContainText("Finished at 5h 00m, 21h 00m under Main (26h).");
    await expect(first().getByRole("list", { name: "Lines in the graph" })).toHaveCount(0);
    // An ended run averages its dated play (5h over 16 days), in the same format.
    await expect(panel.locator(".rn-stat", { hasText: "Hours per week" }).locator("dd")).toHaveText("2h 11m");

    await page.request.post(`api/games/${id}/start`, { headers: H, data: { target: "Main", mode: "new" } });
    panel = await openRuns(page, id);
    // The run being played has the graph; with no dated play yet it says so instead of drawing one.
    const second = panel.getByRole("group", { name: "Pace of Run 2" });
    await expect(second).toContainText("The graph needs play dated on at least two days.");
    await expect(second.locator("svg")).toHaveCount(0);
    await expect(first()).toHaveCount(0);
    await panel.getByRole("region", { name: "Run 1" }).getByRole("button", { name: "Show pace" }).click();
    await expect(first()).toContainText("Finished at 5h 00m");
    await expect(second).toHaveCount(0);
    await panel.getByRole("region", { name: "Run 1" }).getByRole("button", { name: "Hide pace" }).click();
    await expect(first()).toHaveCount(0);
  } finally {
    await cleanup(page, title);
  }
});

test("on hold, past the target, ongoing and without a length", async ({ page }) => {
  const title = `E2E pace states ${Date.now()}`;
  const { id, ptId } = await makeRun(page, title, "26h", DAYS);
  try {
    const pace = async () => (await openRuns(page, id)).getByRole("group", { name: "Pace of Run 1" });
    await page.request.patch(`api/playthroughs/${ptId}`, { headers: H, data: { onHold: true } });
    let p = await pace();
    await expect(p).toContainText("On hold at 5h 00m of Main (26h), so there's no finish date.");
    await expect(p.getByRole("list", { name: "Lines in the graph" })).toHaveCount(0);
    await page.getByRole("tab", { name: "Overview" }).click();
    const finish = page.locator(".dw-fact", { hasText: "Estimated finish" }).locator("dd");
    await expect(finish).toContainText("—");
    await expect(finish).toContainText("On hold");

    await page.request.patch(`api/playthroughs/${ptId}`, { headers: H, data: { onHold: false, hltbMain: "2h" } });
    p = await pace();
    await expect(p).toContainText("You're 3h 00m past Main (2h).");

    await page.request.patch(`api/games/${id}`, { headers: H, data: { ongoing: true } });
    p = await pace();
    await expect(p).toContainText("This game is ongoing, so there's no target or finish date.");
    await expect(p.locator(".pc-target")).toHaveCount(0);

    await page.request.patch(`api/games/${id}`, { headers: H, data: { ongoing: false, hltbMain: null } });
    await page.request.patch(`api/playthroughs/${ptId}`, { headers: H, data: { hltbMain: null } });
    p = await pace();
    await expect(p).toContainText("5h 00m played. There's no HowLongToBeat time for Main yet.");
    await expect(p.locator(".pc-target")).toHaveCount(0);
  } finally {
    await cleanup(page, title);
  }
});

test("a run with no playthrough has no pace section", async ({ page }) => {
  const title = `E2E pace untracked ${Date.now()}`;
  const created = await (await page.request.post("api/games", { headers: H, data: { title, hltbMain: "26h" } })).json();
  const id = created.result.id as number;
  try {
    await page.request.post(`api/games/${id}/complete`, { headers: H, data: { score: 7 } });
    const panel = await openRuns(page, id);
    await expect(panel.getByRole("region", { name: "Run 1" })).toBeVisible();
    await expect(panel.getByRole("group", { name: /^Pace of/ })).toHaveCount(0);
    await expect(panel.getByRole("button", { name: /pace/i })).toHaveCount(0);
  } finally {
    await cleanup(page, title);
  }
});

/** Runs: new run vs continue when starting again, run names, the Runs tab, drop and undo. Makes its own game and undoes everything. */
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });
const H = { "x-gt-client": "e2e" };

async function setup(page: Page, title: string) {
  const created = await (await page.request.post("api/games", { headers: H, data: { title } })).json();
  const id = created.result.id as number;
  const start = await (await page.request.post(`api/games/${id}/start`, { headers: H, data: { target: "Main", startedOn: "2026-11-01" } })).json();
  await page.request.post(`api/playthroughs/${start.result.playthrough.id}/sessions`, { headers: H, data: { duration: "2h" } });
  await page.request.post(`api/games/${id}/complete`, { headers: H, data: { score: 8, notes: "Great first run", hundredPercent: true } });
  return id;
}
const detail = async (page: Page, id: number) => (await page.request.get(`api/games/${id}`)).json();

async function cleanup(page: Page, title: string) {
  const list = (await (await page.request.get("api/activity", { params: { limit: "60" } })).json()).items as { id: number; action: string; undoneAt: string | null; summary: string }[];
  for (const a of list) if (a.action !== "undo" && !a.undoneAt && a.summary.includes(title)) await page.request.post(`api/activity/${a.id}/undo`, { headers: H });
}

test("play again asks new run or continue; a new run starts from 0 hours and keeps a name", async ({ page }) => {
  const title = `E2E runs ${Date.now()}`;
  const id = await setup(page, title);
  try {
    await page.goto(`completed?game=${id}`);
    await page.getByRole("button", { name: "Play again" }).click();
    const dlg = page.getByRole("dialog", { name: "Start playing" });
    // The run ended today, so continuing is the default.
    await expect(dlg.getByRole("button", { name: /Continue Run 1/ })).toHaveAttribute("aria-pressed", "true");
    await dlg.getByRole("button", { name: "New run" }).click();
    await expect(dlg.getByLabel("Run name (optional)")).toHaveAttribute("placeholder", "Run 2");
    await expect(dlg.getByLabel("On the clock at start")).toHaveValue("2h 00m");
    await dlg.getByLabel("Run name (optional)").fill("100%");
    await dlg.getByRole("button", { name: "Start playing" }).click();
    await expect(dlg).toBeHidden();
    const d = await detail(page, id);
    expect(d.playthroughs).toHaveLength(2);
    const run2 = d.playthroughs.find((p: { active: boolean }) => p.active);
    expect(run2).toMatchObject({ name: "100%", clockStartMin: 120, playedMin: 120 });
    expect(d.completions).toHaveLength(1);

    // Runs tab: this run's hours start from 0; the completed run keeps its score and review.
    await page.request.post(`api/playthroughs/${run2.id}/sessions`, { headers: H, data: { duration: "30m" } });
    await page.goto(`playing?game=${id}`);
    await page.getByRole("tab", { name: "Runs" }).click();
    const panel = page.getByRole("tabpanel");
    const second = panel.getByRole("region", { name: "100%" });
    await expect(second).toContainText("Playing");
    await expect(second).toContainText("0h 30m");
    await expect(second).toContainText("Replay: 2h 00m was already on the clock");
    const first = panel.getByRole("region", { name: "Run 1" });
    await expect(first).toContainText("Mastered");
    await expect(first).toContainText("2h 00m");
    await expect(first).toContainText("8/10");
    await expect(first).toContainText("Great first run");

    // Rename inline.
    await first.getByRole("button", { name: "Rename Run 1" }).click();
    await first.getByLabel("Name of Run 1").fill("First playthrough");
    await first.getByLabel("Name of Run 1").press("Enter");
    await expect(panel.getByRole("region", { name: "First playthrough" })).toBeVisible();
    expect((await detail(page, id)).playthroughs.find((p: { active: boolean }) => !p.active).name).toBe("First playthrough");
    // Edit the review.
    await panel.getByRole("region", { name: "First playthrough" }).getByRole("button", { name: "Edit run" }).click();
    await panel.getByLabel("Review").fill("Still great");
    await panel.getByRole("button", { name: "Save run" }).click();
    await expect(panel.getByRole("region", { name: "First playthrough" })).toContainText("Still great");
    expect((await detail(page, id)).completions[0].notes).toBe("Still great");
  } finally {
    await cleanup(page, title);
  }
});

test("continue reopens the latest run with its hours; the completion stays", async ({ page }) => {
  const title = `E2E continue ${Date.now()}`;
  const id = await setup(page, title);
  try {
    await page.goto(`completed?game=${id}`);
    await page.getByRole("button", { name: "Play again" }).click();
    const dlg = page.getByRole("dialog", { name: "Start playing" });
    await dlg.getByRole("button", { name: "Start playing" }).click();
    await expect(dlg).toBeHidden();
    const d = await detail(page, id);
    expect(d.playthroughs).toHaveLength(1);
    expect(d.playthroughs[0]).toMatchObject({ active: true, playedMin: 120, clockStartMin: 0 });
    expect(d.completions).toHaveLength(1);
    expect(d.game.status).toBe("playing");
  } finally {
    await cleanup(page, title);
  }
});

test("drop a run from the drawer: it goes to the backlog as Dropped, and Undo brings it back", async ({ page }) => {
  const title = `E2E drop ${Date.now()}`;
  const created = await (await page.request.post("api/games", { headers: H, data: { title } })).json();
  const id = created.result.id as number;
  await page.request.post(`api/games/${id}/start`, { headers: H, data: { target: "Main" } });
  try {
    await page.goto(`playing?game=${id}`);
    // The game's window has its own More; so has the top card of the page behind it.
    await page.getByRole("dialog", { name: title }).getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: "Drop run" }).click();
    await expect.poll(async () => (await detail(page, id)).game.status).toBe("backlog");
    const d = await detail(page, id);
    expect(d.playthroughs[0]).toMatchObject({ active: false, result: "dropped" });
    expect(d.playthroughs[0].endedOn).toBeTruthy();
    await page.getByRole("tab", { name: "Runs" }).click();
    await expect(page.getByRole("tabpanel").getByRole("region", { name: "Run 1" })).toContainText("Dropped");
    await page.getByRole("button", { name: "Undo" }).last().click();
    await expect.poll(async () => (await detail(page, id)).game.status).toBe("playing");
    expect((await detail(page, id)).playthroughs[0]).toMatchObject({ active: true, result: null, endedOn: null });
  } finally {
    await cleanup(page, title);
  }
});

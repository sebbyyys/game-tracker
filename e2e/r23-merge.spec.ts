/** Merging duplicate games: the Possible duplicates list and the right-click "Merge into…". Makes its own games and cleans up. */
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });
const H = { "x-gt-client": "e2e" };

async function cleanup(page: Page, title: string) {
  const list = (await (await page.request.get("api/activity", { params: { limit: "80" } })).json()).items as { id: number; action: string; undoneAt: string | null; summary: string }[];
  for (const a of list) if (a.action !== "undo" && !a.undoneAt && a.summary.includes(title)) await page.request.post(`api/activity/${a.id}/undo`, { headers: H });
}
const make = async (page: Page, title: string, extra: object = {}) => (await (await page.request.post("api/games", { headers: H, data: { title, ...extra } })).json()).result.id as number;
const ach = (page: Page, gameId: number, name: string) => page.request.post("api/achievements", { headers: H, data: { gameId, name } });
const detail = async (page: Page, id: number) => page.request.get(`api/games/${id}`);

test("a duplicate pair is merged from Settings, and Undo brings the second game back", async ({ page }) => {
  const title = `E2E merge ${Date.now()}`;
  const a = await make(page, title, { releaseYear: 2020 });
  const b = await make(page, title, { genre: "Puzzle" });
  try {
    await ach(page, a, "Shared");
    await ach(page, b, "Shared");
    await ach(page, b, "Only on b");
    await page.goto("settings#duplicates");
    const row = page.locator("#duplicates .dup-row").filter({ hasText: title });
    await expect(row).toBeVisible();
    await expect(row).toContainText("Same title");
    await row.getByRole("button", { name: /^Merge/ }).click();

    const dlg = page.getByRole("dialog", { name: "Merge these games?" });
    await expect(dlg).toBeVisible();
    await expect(dlg.getByRole("radio", { name: `Keep ${title}` })).toHaveCount(2);
    await expect(dlg.getByRole("list", { name: "What a merge does" })).toContainText("achievement");
    await dlg.getByRole("button", { name: "Merge" }).click();
    await expect(page.locator(".toasts")).toContainText(`Merged ${title} into ${title}`);

    // Both have the same title, so check the data: one game is gone, the other holds both achievements and both fields.
    const gone = [(await detail(page, a)).status(), (await detail(page, b)).status()].sort();
    expect(gone).toEqual([200, 404]);
    const keptId = (await detail(page, a)).status() === 200 ? a : b;
    const kept = await (await detail(page, keptId)).json();
    expect(kept.achievements.map((x: { name: string }) => x.name).sort()).toEqual(["Only on b", "Shared"]);
    expect(kept.game).toMatchObject({ releaseYear: 2020, genre: "Puzzle" });
    await expect(row).toHaveCount(0);

    await page.locator(".toasts").getByRole("button", { name: "Undo" }).click();
    await expect.poll(async () => [(await detail(page, a)).status(), (await detail(page, b)).status()]).toEqual([200, 200]);
  } finally {
    await cleanup(page, title);
  }
});

test("Merge into… from the right-click menu picks a game, then merges", async ({ page }) => {
  const stamp = Date.now();
  const from = `E2E from ${stamp}`;
  const into = `E2E into ${stamp}`;
  const a = await make(page, from);
  const b = await make(page, into);
  try {
    await ach(page, a, "Moves over");
    await page.request.post(`api/games/${a}/start`, { headers: H, data: { target: "Main" } });
    await page.goto("playing");
    const rowA = page.locator(`[data-game-id="${a}"]`).first();
    await rowA.click({ button: "right", position: { x: 40, y: 12 } });
    await page.getByRole("menuitem", { name: "Merge into…" }).click();
    const dlg = page.getByRole("dialog", { name: "Merge into another game" });
    await dlg.getByRole("combobox").fill(into);
    await dlg.getByRole("option", { name: new RegExp(into) }).click();
    const confirm = page.getByRole("dialog", { name: "Merge these games?" });
    await expect(confirm.getByRole("radio", { name: `Keep ${into}` })).toBeChecked();
    await confirm.getByRole("button", { name: "Merge" }).click();
    await expect(page.locator(".toasts")).toContainText(`Merged ${from} into ${into}`);
    expect((await detail(page, a)).status()).toBe(404);
    const kept = await (await detail(page, b)).json();
    expect(kept.achievements.map((x: { name: string }) => x.name)).toEqual(["Moves over"]);
    expect(kept.game.status).toBe("playing");
    expect(kept.playthroughs).toHaveLength(1);
  } finally {
    await cleanup(page, `E2E from ${stamp}`);
    await cleanup(page, `E2E into ${stamp}`);
  }
});

test("two games that both have a run in progress can't be merged", async ({ page }) => {
  const title = `E2E merge run ${Date.now()}`;
  const a = await make(page, title);
  const b = await make(page, title);
  try {
    await page.request.post(`api/games/${a}/start`, { headers: H, data: { target: "Main" } });
    await page.request.post(`api/games/${b}/start`, { headers: H, data: { target: "Main" } });
    await page.goto("settings#duplicates");
    await page.locator("#duplicates .dup-row").filter({ hasText: title }).getByRole("button", { name: /^Merge/ }).click();
    const dlg = page.getByRole("dialog", { name: "Merge these games?" });
    await expect(dlg.getByRole("alert")).toContainText("run in progress");
    await expect(dlg.getByRole("button", { name: "Merge" })).toBeDisabled();
  } finally {
    await cleanup(page, title);
  }
});

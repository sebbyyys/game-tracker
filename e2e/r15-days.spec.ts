/** Log time: add, edit and delete hand-logged time in the game's History tab, each undoable. Makes its own game and undoes everything. */
import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });
const H = { "x-gt-client": "e2e" };

test("log, edit and delete hand-logged time; undo puts the total back", async ({ page }) => {
  const title = `E2E days ${Date.now()}`;
  const created = await (await page.request.post("api/games", { headers: H, data: { title } })).json();
  const id = created.result.id as number;
  await page.request.post(`api/games/${id}/start`, { headers: H, data: { target: "Main" } });
  const played = async () => (await (await page.request.get(`api/games/${id}`)).json()).playthroughs[0].playedMin as number;
  try {
    await page.goto(`playing?game=${id}`);
    const logDlg = page.getByRole("dialog", { name: "Log time" });
    const editDlg = page.getByRole("dialog", { name: "Edit logged time" });
    await page.getByRole("tab", { name: "Play history" }).click();
    await page.getByRole("tabpanel").getByRole("button", { name: "Play time", exact: true }).click();
    await page.getByRole("tabpanel").getByRole("button", { name: "Log time", exact: true }).click();
    await logDlg.getByLabel("How long").fill("1h 30m");
    await logDlg.getByRole("button", { name: "Log time", exact: true }).click();
    const row = page.locator(".dw-sessions li").first();
    await expect(row).toContainText("1h 30m");
    await expect(row).toContainText("Logged");
    expect(await played()).toBe(90);

    await row.getByRole("button", { name: /Edit the 1h 30m session/ }).click();
    await editDlg.getByLabel("How long").fill("2h");
    await editDlg.getByRole("button", { name: "Save" }).click();
    await expect(page.locator(".dw-sessions li").first()).toContainText("2h");
    expect(await played()).toBe(120);

    await page.locator(".dw-sessions li").first().getByRole("button", { name: /Delete the 2h/ }).click();
    await expect(page.locator(".dw-sessions li")).toHaveCount(0);
    expect(await played()).toBe(0);
    // Undo from the toast brings it back.
    await page.getByRole("button", { name: "Undo" }).last().click();
    await expect(page.locator(".dw-sessions li").first()).toContainText("2h");
    expect(await played()).toBe(120);
  } finally {
    // Newest first: undo everything this test did to its own game.
    const list = (await (await page.request.get("api/activity", { params: { limit: "40" } })).json()).items as { id: number; action: string; undoneAt: string | null; summary: string }[];
    for (const a of list) if (a.action !== "undo" && !a.undoneAt && a.summary.includes(title)) await page.request.post(`api/activity/${a.id}/undo`, { headers: H });
  }
});

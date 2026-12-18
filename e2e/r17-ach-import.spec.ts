/** Round 17: Import list for one game: paste, preview, save, re-import shows "Already there", undo. Uses a throwaway game. */
import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });
const HEADERS = { "x-gt-client": "1" };
const LIST = "Alpha Win\nDo alpha.\n\nBeta Win\nDo beta.\n\nGamma Win";

test("paste a list, preview, save, re-import is already there, undo", async ({ page }) => {
  await page.goto("./");
  const gameId = (await (await page.request.post("api/games", { headers: HEADERS, data: { title: `Import ${Date.now()}` } })).json()).result.id as number;
  const count = async () => ((await (await page.request.get(`api/achievements?gameId=${gameId}`)).json()) as unknown[]).length;
  try {
    await page.goto(`achievements?tab=one&gameId=${gameId}`);
    await page.getByRole("button", { name: "Import list…" }).click();
    const dlg = page.getByRole("dialog", { name: "Import achievements" });
    await dlg.getByRole("textbox", { name: "Paste your list" }).fill(LIST);
    await expect(dlg.getByTestId("import-summary")).toHaveText("3 new, 0 will update, 0 already there");
    await dlg.getByRole("checkbox", { name: "Skip Gamma Win" }).check();
    await dlg.getByRole("button", { name: "Import 2" }).click();
    await expect(page.getByText("Imported 2 achievements.")).toBeVisible();
    expect(await count()).toBe(2);

    // The same list again: the two are already there, the third is still new.
    await page.getByRole("button", { name: "Import list…" }).click();
    await dlg.getByRole("textbox", { name: "Paste your list" }).fill(LIST);
    await expect(dlg.getByTestId("import-summary")).toHaveText("1 new, 0 will update, 2 already there");
    await dlg.getByRole("checkbox", { name: "Skip Gamma Win" }).check();
    await expect(dlg.getByRole("button", { name: "Import" })).toBeDisabled();
    await dlg.getByRole("button", { name: "Cancel" }).click();

    // Undo the first import from its toast.
    await page.locator(".toast", { hasText: "Imported 2 achievements." }).getByRole("button", { name: "Undo" }).click();
    await expect.poll(count).toBe(0);
  } finally {
    await page.request.delete(`api/games/${gameId}`, { headers: HEADERS });
  }
});

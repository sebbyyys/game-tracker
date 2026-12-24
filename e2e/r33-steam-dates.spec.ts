/**
 * Purchase dates from Steam: paste a licences page, check the preview, set the dates and undo them, on desktop and
 * phone. Makes its own games (made-up names) and removes them.
 */
import { expect, test, type Page } from "@playwright/test";

const H = { "x-gt-client": "e2e" };
let made: number[] = [];
let n = 0;

const addedOn = async (page: Page, id: number) => (await (await page.request.get(`api/games/${id}`)).json()).game.addedOn as string | null;
async function game(page: Page, title: string, data: object = {}) {
  const res = await page.request.post("api/games", { headers: H, data: { title, platform: "PC", ...data } });
  expect(res.ok()).toBeTruthy();
  const id = (await res.json()).result.id as number;
  made.push(id);
  return id;
}

/** Three tracked games and the page that mentions them, under names no other run has used. */
async function setUp(page: Page) {
  const s = `${Date.now() % 1_000_000}${n++}`;
  const names = { orchard: `E2E Orchard ${s}`, lamp: `E2E Lantern ${s}`, forge: `E2E Forge ${s}` };
  const ids = {
    orchard: await game(page, names.orchard, { addedOn: "2025-05-05" }),
    lamp: await game(page, names.lamp, { addedOn: "2019-01-01" }),
    forge: await game(page, names.forge, { addedOn: "2025-06-06" }),
  };
  const row = (date: string, name: string, method = "Steam Store") => `${date}\t${name}\tSearch\t${method}`;
  const text = [
    "Licenses and product key activations",
    "Date\tItem\tSteamDB\tAcquisition Method",
    row("12 Dec, 2023", `${names.orchard}® - Ultimate Edition`),
    row("3 Mar, 2024", names.lamp, "Retail"),
    row("4 Apr, 2024", `Unheard Of ${s} & Friends`),
    row("5 May, 2024", `RemoveSomething ${s} Demo`, "Complimentary"),
    "Privacy Policy",
  ].join("\n");
  return { s, names, ids, text };
}

async function openDialog(page: Page) {
  await page.goto("settings#steam");
  await page.locator("#steam").getByRole("button", { name: "Paste purchase dates" }).click();
  const dlg = page.getByRole("dialog", { name: "Purchase dates from Steam" });
  await dlg.getByRole("button", { name: "From the licences page" }).click();
  await expect(dlg.getByRole("link", { name: "your Steam licences page" })).toHaveAttribute("target", "_blank");
  return dlg;
}
async function preview(page: Page, text: string) {
  const dlg = await openDialog(page);
  await dlg.getByLabel("The copied page").fill(text);
  await dlg.getByRole("button", { name: "Preview" }).click();
  return dlg;
}

test.afterEach(async ({ page }) => {
  for (const id of made.splice(0)) await page.request.delete(`api/games/${id}`, { headers: H });
});

for (const [name, use] of [
  ["desktop", { viewport: { width: 1440, height: 900 } }],
  ["phone", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }],
] as const) {
  test.describe(name, () => {
    test.use(use);

    test("preview, set the dates, undo, and paste again", async ({ page }) => {
      const { s, names, ids, text } = await setUp(page);
      const dlg = await preview(page, text);
      await expect(dlg).toContainText("Read 4 licences: 2 games matched, 1 not matched, 1 skipped.");
      const list = dlg.getByRole("list", { name: "Matched games" });
      const orchard = list.getByRole("listitem").filter({ hasText: names.orchard });
      const lamp = list.getByRole("listitem").filter({ hasText: names.lamp });
      await expect(orchard.getByRole("checkbox")).toBeChecked();
      await expect(orchard).toContainText("5 May 2025");
      await expect(orchard).toContainText("12 Dec 2023");
      await expect(lamp.getByRole("checkbox")).not.toBeChecked();
      await expect(lamp).toContainText("Later than the current date");
      // Nothing is written by looking.
      expect(await addedOn(page, ids.orchard)).toBe("2025-05-05");

      await dlg.getByText("Demos and free weekends skipped (1)").click();
      await expect(dlg).toContainText(`Something ${s} Demo`);
      await dlg.getByText("Not matched (1)").click();
      await dlg.getByRole("combobox", { name: /^Game for/ }).fill(names.forge);
      await dlg.getByRole("option", { name: names.forge }).click();
      await expect(dlg.getByRole("list", { name: "Not matched" }).getByRole("checkbox")).toBeChecked();

      await dlg.getByRole("button", { name: "Set 2 dates" }).click();
      await expect(dlg).toBeHidden();
      const toast = page.locator(".toast").filter({ hasText: 'Set "Got it on" for 2 games.' });
      await expect(toast).toBeVisible();
      expect(await addedOn(page, ids.orchard)).toBe("2023-12-12");
      expect(await addedOn(page, ids.forge)).toBe("2024-04-04");
      expect(await addedOn(page, ids.lamp)).toBe("2019-01-01");

      await toast.getByRole("button", { name: "Undo" }).click();
      await expect.poll(() => addedOn(page, ids.orchard)).toBe("2025-05-05");
      expect(await addedOn(page, ids.forge)).toBe("2025-06-06");

      // Set one again, then paste the same page: it says so.
      await (await preview(page, text)).getByRole("button", { name: "Set 1 date" }).click();
      await expect.poll(() => addedOn(page, ids.orchard)).toBe("2023-12-12");
      const again = await preview(page, text);
      const row = again.getByRole("list", { name: "Matched games" }).getByRole("listitem").filter({ hasText: names.orchard });
      await expect(row).toContainText("Already set");
      await expect(row.getByRole("checkbox")).toBeDisabled();
      await expect(again.getByRole("button", { name: "Set dates" })).toBeDisabled();
    });
  });
}

test("numeric dates are asked about, and the pasted text is gone after closing", async ({ page }) => {
  const { names, ids } = await setUp(page);
  const dlg = await preview(page, `03/04/2024\t${names.orchard}\tSteam Store`);
  await expect(dlg).toContainText("can be read two ways");
  await dlg.getByRole("button", { name: "Day first: 3 Apr 2024" }).click();
  await expect(dlg.getByRole("list", { name: "Matched games" })).toContainText("3 Apr 2024");
  await page.keyboard.press("Escape");
  await expect(dlg).toBeHidden();
  await page.locator("#steam").getByRole("button", { name: "Paste purchase dates" }).click();
  await dlg.getByRole("button", { name: "From the licences page" }).click();
  await expect(dlg.getByLabel("The copied page")).toHaveValue("");
  expect(await addedOn(page, ids.orchard)).toBe("2025-05-05");
});

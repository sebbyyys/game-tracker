/**
 * Round 44: from "Not matched" in Steam's purchase dates you can add a game, one row at a time, and only if you choose it.
 * Makes its own games (made-up names) and removes them. SHOTS=<folder> also saves screenshots.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { pickOption } from "./select-helpers";

test.use({ viewport: { width: 1280, height: 900 } });
const H = { "x-gt-client": "e2e" };
const today = new Date().toLocaleDateString("sv");
let stamp = "";
let n = 0;

type G = { id: number; title: string; status: string; owned: boolean; addedOn: string | null };
const mine = async (page: Page) => (await (await page.request.get("api/games", { params: { q: stamp } })).json()) as G[];
const titles = async (page: Page) => (await mine(page)).map((g) => g.title).sort();

/** One tracked game, and a licence page with that game and three you don't track. */
async function setUp(page: Page) {
  stamp = `${Date.now() % 1_000_000}${n++}`;
  const names = { tracked: `Zz Tracked ${stamp}`, alder: `Zz Alder ${stamp}`, birch: `Zz Birch ${stamp}`, cedar: `Zz Cedar ${stamp}` };
  const res = await page.request.post("api/games", { headers: H, data: { title: names.tracked, platform: "PC", addedOn: "2025-05-05" } });
  expect(res.ok(), await res.text()).toBeTruthy();
  const row = (date: string, name: string) => `${date}\t${name}\tSearch\tSteam Store`;
  const text = [
    "Date\tItem\tSteamDB\tAcquisition Method",
    row("12 Dec, 2023", names.tracked),
    row("1 Feb, 2024", `${names.alder}® - Deluxe Edition`),
    row("2 Mar, 2024", names.birch),
    row("3 Apr, 2024", names.cedar),
  ].join("\n");
  return { names, text, licence: `${names.alder}® - Deluxe Edition` };
}

async function preview(page: Page, text: string) {
  await page.goto("settings#steam");
  await page.locator("#steam").getByRole("button", { name: "Paste purchase dates" }).click();
  const dlg = page.getByRole("dialog", { name: "Purchase dates from Steam" });
  await dlg.getByRole("button", { name: "From the licences page" }).click();
  await dlg.getByLabel("The copied page").fill(text);
  await dlg.getByRole("button", { name: "Preview" }).click();
  await expect(dlg).toContainText("added only if you choose it");
  await dlg.getByText("Not matched (3)").click();
  return dlg;
}

const rowOf = (dlg: Locator, name: string) => dlg.getByRole("list", { name: "Not matched" }).getByRole("listitem").filter({ hasText: name });
const addTo = (row: Locator) => row.getByRole("combobox", { name: /^Add to/ });
const pickBox = (row: Locator) => row.getByRole("combobox", { name: /^Game for/ });
const titleBox = (row: Locator) => row.getByLabel("Title", { exact: true });
const footer = (dlg: Locator) => dlg.locator(".df .btn.primary");

async function shot(page: Page, name: string) {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
}

/** Choose a status on all three rows and fill in what each asks. */
async function fillAll(page: Page, dlg: Locator, names: { birch: string; cedar: string }, licence: string) {
  const [alder, birch, cedar] = [rowOf(dlg, licence), rowOf(dlg, names.birch), rowOf(dlg, names.cedar)];
  await pickOption(page, addTo(alder), "Backlog");
  await pickOption(page, addTo(birch), "Now playing");
  await expect(birch.getByLabel("Started on")).toHaveValue(today);
  await birch.getByLabel("Started on").fill("2023-02-03");
  await pickOption(page, addTo(cedar), "Completed");
  // The finish date starts empty and is needed.
  await expect(cedar.getByLabel("Finished on")).toHaveValue("");
  await expect(footer(dlg)).toBeDisabled();
  await cedar.getByLabel("Finished on").fill("2024-06-07");
  await cedar.getByRole("group", { name: "Score" }).getByRole("button", { name: "8", exact: true }).click();
  await cedar.getByLabel("Hours played (optional)").fill("lots");
  await expect(footer(dlg)).toBeDisabled();
  await cedar.getByLabel("Hours played (optional)").fill("12h 30m");
  return { alder, birch, cedar };
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem("gt-style")) localStorage.setItem("gt-style", "classic");
  });
});
test.afterEach(async ({ page }) => {
  for (const g of await mine(page)) await page.request.delete(`api/games/${g.id}`, { headers: H });
});

test("nothing is added unless chosen; one game to each status, and one Undo", async ({ page }) => {
  const { names, text, licence } = await setUp(page);
  const dlg = await preview(page, text);
  for (const name of [licence, names.birch, names.cedar]) await expect(addTo(rowOf(dlg, name))).toHaveText("Don't add");
  await expect(footer(dlg)).toHaveText("Set 1 date");

  const { alder } = await fillAll(page, dlg, names, licence);
  // The title is the licence name without its edition and marks.
  await expect(titleBox(alder)).toHaveValue(names.alder);
  await expect(alder).toContainText("Got it on: 1 Feb 2024");
  await expect(footer(dlg)).toHaveText("Set 1 date and add 3 games");
  await shot(page, "classic-dark-desktop-bottom");
  await alder.scrollIntoViewIfNeeded();
  await dlg.locator(".db").evaluate((el) => (el.scrollTop = el.scrollHeight - el.clientHeight - 260));
  await shot(page, "classic-dark-desktop-middle");
  await alder.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await shot(page, "classic-dark-desktop-top");
  await footer(dlg).click();
  await expect(dlg).toBeHidden();
  const toast = page.locator(".toast").filter({ hasText: 'Added 3 games from your Steam licences and set "Got it on" for 1 game.' });
  await expect(toast).toBeVisible();

  const by = Object.fromEntries((await mine(page)).map((g) => [g.title, g]));
  expect(by[names.alder]).toMatchObject({ status: "backlog", owned: true, addedOn: "2024-02-01" });
  expect(by[names.birch]).toMatchObject({ status: "playing", owned: true, addedOn: "2024-03-02" });
  expect(by[names.cedar]).toMatchObject({ status: "completed", owned: true, addedOn: "2024-04-03" });
  expect(by[names.tracked]).toMatchObject({ addedOn: "2023-12-12" });
  const full = async (id: number) => (await (await page.request.get(`api/games/${id}`)).json()) as { playthroughs: { startedOn: string }[]; completions: { completedOn: string; score: number; playedMin: number }[] };
  expect((await full(by[names.birch]!.id)).playthroughs).toMatchObject([{ startedOn: "2023-02-03" }]);
  expect((await full(by[names.cedar]!.id)).completions).toMatchObject([{ completedOn: "2024-06-07", score: 8, playedMin: 750 }]);

  await toast.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => titles(page)).toEqual([names.tracked]);
  expect((await mine(page))[0]).toMatchObject({ addedOn: "2025-05-05" });
});

test("a title you already track, or on two rows, blocks saving; pick by hand and Add to exclude each other", async ({ page }) => {
  const { names, text, licence } = await setUp(page);
  const dlg = await preview(page, text);
  const [alder, birch] = [rowOf(dlg, licence), rowOf(dlg, names.birch)];
  // Leave the matched game out, so only additions count.
  await dlg.getByRole("list", { name: "Matched games" }).getByRole("checkbox").uncheck();
  await expect(footer(dlg)).toHaveText("Set dates");
  await expect(footer(dlg)).toBeDisabled();

  await pickOption(page, addTo(alder), "Backlog");
  await expect(footer(dlg)).toHaveText("Add 1 game");
  await titleBox(alder).fill(`  ${names.tracked.toUpperCase()} `);
  await expect(alder).toContainText("You already track this title.");
  await expect(titleBox(alder)).toHaveAttribute("aria-invalid", "true");
  await expect(footer(dlg)).toBeDisabled();
  await expect(dlg.getByRole("status")).toContainText("1 game to add needs a fix");
  await alder.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await shot(page, "duplicate-warning");

  await pickOption(page, addTo(birch), "Backlog");
  await titleBox(alder).fill(names.birch);
  await expect(alder).toContainText("Another row is adding this title.");
  await expect(birch).toContainText("Another row is adding this title.");
  await expect(footer(dlg)).toBeDisabled();
  await pickOption(page, addTo(birch), "Don't add");
  await expect(titleBox(birch)).toHaveCount(0);
  await expect(footer(dlg)).toBeEnabled();

  // Picking a game you have drops the addition; choosing Add to again empties the pick box.
  await pickBox(alder).fill(names.tracked);
  await expect(addTo(alder)).toHaveText("Don't add");
  await expect(titleBox(alder)).toHaveCount(0);
  await expect(alder.getByRole("checkbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await pickOption(page, addTo(alder), "Backlog");
  await expect(pickBox(alder)).toHaveValue("");
  await expect(alder.getByRole("checkbox")).toHaveCount(0);

  await dlg.getByRole("button", { name: "Back" }).click();
  await dlg.getByRole("button", { name: "Preview" }).click();
  await dlg.getByText("Not matched (3)").click();
  await expect(addTo(rowOf(dlg, licence))).toHaveText("Don't add");
  await page.keyboard.press("Escape");
  await expect(dlg).toBeHidden();
  expect(await titles(page)).toEqual([names.tracked]);
});

test("Add to works from the keyboard, and one added game is named", async ({ page }) => {
  const { names, text } = await setUp(page);
  const dlg = await preview(page, text);
  await dlg.getByRole("list", { name: "Matched games" }).getByRole("checkbox").uncheck();
  const birch = rowOf(dlg, names.birch);
  await pickBox(birch).focus();
  // Past the pick box's own arrow button, if it takes focus.
  await page.keyboard.press("Tab");
  if (!(await addTo(birch).evaluate((el) => el === document.activeElement))) await page.keyboard.press("Tab");
  await expect(addTo(birch)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listbox")).toBeVisible();
  // Escape closes the list only.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(dlg).toBeVisible();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(addTo(birch)).toHaveText("Backlog");
  await expect(addTo(birch)).toBeFocused();
  // Enter in the title does not save by itself.
  await titleBox(birch).press("Enter");
  await expect(dlg).toBeVisible();
  await footer(dlg).press("Enter");
  await expect(dlg).toBeHidden();
  await expect(page.locator(".toast").filter({ hasText: `Added ${names.birch} to your backlog from your Steam licences.` })).toBeVisible();
  expect(await titles(page)).toEqual([names.birch, names.tracked].sort());
});

for (const [look, theme, use] of [
  ["classic", "light", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }],
  ["lamplight", "dark", { viewport: { width: 1280, height: 900 } }],
  ["handheld", "light", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }],
] as const) {
  test.describe(`${look} ${theme} ${use.viewport.width}`, () => {
    test.use(use);

    test("fits, with room to tap", async ({ page }) => {
      await page.addInitScript(([s, t]) => (localStorage.setItem("gt-style", s), localStorage.setItem("gt-theme", t)), [look, theme] as const);
      const { names, text, licence } = await setUp(page);
      const dlg = await preview(page, text);
      const { alder, cedar } = await fillAll(page, dlg, names, licence);
      // Only the list scrolls: the sheet itself never does, so its heading and buttons stay put.
      expect(await dlg.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
      await expect(cedar.getByLabel("Finished on")).not.toHaveAttribute("aria-invalid", "true");
      const size = use.viewport.width < 600 ? "phone" : "desktop";
      await alder.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await shot(page, `${look}-${theme}-${size}-top`);
      await cedar.evaluate((el) => el.scrollIntoView({ block: "start" }));
      await shot(page, `${look}-${theme}-${size}-completed`);
      expect(await dlg.locator(".db").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      if (size === "phone") {
        // The footer buttons are the app's own, which widen their tap area rather than their box.
        for (const el of [addTo(cedar), pickBox(cedar), titleBox(cedar), cedar.getByLabel("Finished on")]) {
          expect((await el.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        }
      }
      await expect(footer(dlg)).toBeEnabled();
    });
  });
}

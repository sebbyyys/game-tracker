/**
 * Round 48: purchase dates from Steam's console list (licences_print), from the log file or the console's text.
 * Makes its own games and logs (all made up) and removes the games. SHOTS=<folder> also saves screenshots.
 */
import { expect, test, type Page } from "@playwright/test";

const H = { "x-gt-client": "e2e" };
let made: number[] = [];
let n = 0;

const addedOn = async (page: Page, id: number) => (await (await page.request.get(`api/games/${id}`)).json()).game.addedOn as string | null;
async function game(page: Page, title: string, data: object) {
  const res = await page.request.post("api/games", { headers: H, data: { title, platform: "PC", ...data } });
  expect(res.ok(), await res.text()).toBeTruthy();
  const id = (await res.json()).result.id as number;
  made.push(id);
  return id;
}

/** A licence as the log file has it: a time stamp on every line, one piece per line. */
const logged = (id: number, on: string, apps: number[], state = "Active") =>
  [`License packageID ${id}:`, " - State   : ", state, " (flags 0x200)", ` - Purchased : ${on} in "", CD Key`, " - Apps\t: ", ...apps.map((a) => `${a}, `), ` (${apps.length} in total)`, " - Depots   : ", "9200001, ", " (1 in total)"]
    .map((l) => `[2026-10-02 17:47:22] ${l}`)
    .join("\r\n");
/** The same as copied from the console window. */
const copied = (id: number, on: string, apps: number[]) =>
  [`License packageID ${id}:`, ` - State   : Active (flags 0x200) - Purchased : ${on} in "GB", Wallet`, ` - Apps\t: ${apps.map((a) => `${a}, `).join("")} (${apps.length} in total)`, " - Depots   : 9200001,  (1 in total)"].join("\n");

/** Four tracked games, a log that knows three of them and one app nobody tracks. */
async function setUp(page: Page) {
  const s = (Date.now() % 1_000_000) * 100 + n++;
  const app = (k: number) => 100_000_000 + s * 10 + k;
  const names = { alder: `Zz Alder ${s}`, birch: `Zz Birch ${s}`, cedar: `Zz Cedar ${s}`, elm: `Zz Elm ${s}` };
  const ids = {
    alder: await game(page, names.alder, { steamAppId: app(1), addedOn: "2025-05-05" }),
    birch: await game(page, names.birch, { steamAppId: app(2), addedOn: "2025-06-06" }),
    cedar: await game(page, names.cedar, { steamAppId: app(3), addedOn: "2025-07-07" }),
    elm: await game(page, names.elm, { steamAppId: app(4), addedOn: "2025-08-08" }),
  };
  const log = [
    "[2026-10-02 17:40:00] ] licences_print",
    logged(9000001, "Tue Dec 12 10:00:00 2023", [app(1)]),
    logged(9000002, "Sat Feb  3 10:00:00 2024", [app(2)], "Inactive"),
    logged(9000003, "Mon Mar  4 10:00:00 2024", [app(3), app(9)]),
    "[2026-10-02 17:48:00] ] quit",
  ].join("\r\n");
  return { names, ids, app, log };
}

const file = (text: string) => ({ name: "console_log.txt", mimeType: "text/plain", buffer: Buffer.from(text) });
async function openDialog(page: Page) {
  await page.goto("settings#steam");
  await page.locator("#steam").getByRole("button", { name: "Get purchase dates" }).click();
  const dlg = page.getByRole("dialog", { name: "Purchase dates from Steam" });
  await expect(dlg.getByRole("button", { name: "From the Steam app" })).toHaveAttribute("aria-pressed", "true");
  return dlg;
}
async function shot(page: Page, name: string) {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, animations: "disabled" });
}
const sideways = (page: Page) => page.evaluate(() => [document.querySelector("dialog[open] .db")!, document.documentElement].map((el) => el.scrollWidth - el.clientWidth));

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem("gt-style")) localStorage.setItem("gt-style", "classic");
  });
});
test.afterEach(async ({ page }) => {
  for (const id of made.splice(0)) await page.request.delete(`api/games/${id}`, { headers: H });
});

for (const [name, use] of [
  ["desktop", { viewport: { width: 1440, height: 900 } }],
  ["phone", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }],
] as const) {
  test.describe(name, () => {
    test.use(use);

    test("choose the log file, review, set the dates and undo", async ({ page }) => {
      const { names, ids, app, log } = await setUp(page);
      const dlg = await openDialog(page);
      await expect(dlg.getByRole("link", { name: "Open the Steam console" })).toHaveAttribute("href", "steam://nav/console");
      await expect(dlg).toContainText("licences_print");
      await expect(dlg).toContainText("~/.local/share/Steam/logs/console_log.txt");
      await expect(dlg).toContainText("C:\\Program Files (x86)\\Steam\\logs\\console_log.txt");
      expect(await sideways(page)).toEqual([0, 0]);
      await shot(page, `${name}-1-first-step`);

      const sent = page.waitForRequest((r) => r.url().endsWith("/api/import/steam-licences/preview"));
      await dlg.getByLabel("Steam's log file").setInputFiles(file(log));
      // Only app ids, dates and "active" leave the browser.
      const body = (await sent).postDataJSON() as { apps: object[] };
      expect(Object.keys(body)).toEqual(["apps"]);
      expect(body.apps).toHaveLength(4);
      expect(body.apps[0]).toEqual({ appId: app(1), date: "2023-12-12", active: true });

      await expect(dlg).toContainText("Read 3 licences: 3 games matched by Steam app.");
      await expect(dlg).toContainText(/of your games with a Steam app (isn't|aren't) in the list\./);
      await expect(dlg).toContainText('To add games you don\'t track, use "From the licences page", because this list has no names.');
      await expect(dlg).not.toContainText("The start of the list is missing");
      const list = dlg.getByRole("list", { name: "Matched games" });
      const row = (title: string) => list.getByRole("listitem").filter({ hasText: title });
      await expect(row(names.alder).getByRole("checkbox")).toBeChecked();
      await expect(row(names.alder)).toContainText(`Steam licence, app ${app(1)}`);
      await expect(row(names.alder)).toContainText("12 Dec 2023");
      await expect(row(names.birch).getByRole("checkbox")).not.toBeChecked();
      await expect(row(names.birch)).toContainText("Inactive licence");
      await expect(page.getByText("Steam lists this licence as inactive", { exact: false })).toHaveCount(1);
      await expect(row(names.cedar).getByRole("checkbox")).toBeChecked();
      await expect(row(names.elm)).toHaveCount(0);
      expect(await sideways(page)).toEqual([0, 0]);
      await shot(page, `${name}-2-review`);

      await dlg.getByRole("button", { name: "Set 2 dates" }).click();
      await expect(dlg).toBeHidden();
      const toast = page.locator(".toast").filter({ hasText: 'Set "Got it on" for 2 games.' });
      await expect(toast).toBeVisible();
      expect(await addedOn(page, ids.alder)).toBe("2023-12-12");
      expect(await addedOn(page, ids.cedar)).toBe("2024-03-04");
      expect(await addedOn(page, ids.birch)).toBe("2025-06-06");

      await toast.getByRole("button", { name: "Undo" }).click();
      await expect.poll(() => addedOn(page, ids.alder)).toBe("2025-05-05");
      expect(await addedOn(page, ids.cedar)).toBe("2025-07-07");
    });

    test("says what is wrong with a wrong file or a cut-off paste", async ({ page }) => {
      const { names, ids, app, log } = await setUp(page);
      const dlg = await openDialog(page);
      await dlg.getByRole("button", { name: "Preview" }).click();
      await expect(dlg.getByRole("alert")).toHaveText("Choose the log file or paste the console's text first.");

      const picker = dlg.getByLabel("Steam's log file");
      await picker.setInputFiles(file("[2026-10-02 17:40:00] nothing to see here\n"));
      await expect(dlg.getByRole("alert")).toHaveText("No licences in that file. Type licences_print in the Steam console first, then choose the file again.");
      await shot(page, `${name}-3-wrong-file`);
      // The next one is read as usual.
      await picker.setInputFiles(file(log));
      await expect(dlg).toContainText("Read 3 licences");
      await dlg.getByRole("button", { name: "Back" }).click();

      // The window kept only the end of the list: the first licence has lost its header.
      const tail = copied(9000001, "Tue Dec 12 10:00:00 2023", [app(1)]).split("\n").slice(1).join("\n");
      await dlg.getByLabel("Or paste the console's text").fill(`${tail}\n${copied(9000003, "Mon Mar  4 10:00:00 2024", [app(3)])}`);
      await dlg.getByRole("button", { name: "Preview" }).click();
      await expect(dlg.getByRole("alert")).toHaveText("The start of the list is missing: Steam's window keeps only the last lines. Choose the log file to get them all.");
      await expect(dlg).toContainText("Read 1 licence: 1 game matched by Steam app.");
      await expect(dlg.getByRole("list", { name: "Matched games" })).toContainText(names.cedar);
      expect(await sideways(page)).toEqual([0, 0]);
      await shot(page, `${name}-4-cut-off`);
      expect(await addedOn(page, ids.cedar)).toBe("2025-07-07");
    });
  });
}

test("each box reads what lands in it", async ({ page }) => {
  const { names, app } = await setUp(page);
  const dlg = await openDialog(page);
  // A copy of the licences page in the Steam box.
  await dlg.getByLabel("Or paste the console's text").fill(`12 Dec, 2023\t${names.alder}\tSteam Store`);
  await dlg.getByRole("button", { name: "Preview" }).click();
  await expect(dlg).toContainText("Read 1 licence: 1 game matched, 0 not matched, 0 skipped.");
  await dlg.getByRole("button", { name: "Back" }).click();

  // The console's text in the licences page box, reached and sent from the keyboard.
  await dlg.getByRole("button", { name: "From the licences page" }).focus();
  await page.keyboard.press("Enter");
  await expect(dlg.getByRole("button", { name: "From the licences page" })).toHaveAttribute("aria-pressed", "true");
  await dlg.getByLabel("The copied page").fill(copied(9000001, "Tue Dec 12 10:00:00 2023", [app(1)]));
  await dlg.getByRole("button", { name: "Preview" }).press("Enter");
  await expect(dlg).toContainText("Read 1 licence: 1 game matched by Steam app.");
});

for (const look of ["classic", "midnight", "lamplight", "handheld"]) {
  for (const [theme, contrast, width] of [["dark", "standard", 390], ["light", "standard", 1280], ["light", "high", 390]] as const) {
    test(`fits: ${look} ${theme} ${contrast} ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
      await page.addInitScript(([s, t, c]) => (localStorage.setItem("gt-style", s), localStorage.setItem("gt-theme", t), localStorage.setItem("gt-contrast", c)), [look, theme, contrast] as const);
      const { log } = await setUp(page);
      const dlg = await openDialog(page);
      expect(await sideways(page)).toEqual([0, 0]);
      await shot(page, `look-${look}-${theme}-${contrast}-${width}-first`);
      await dlg.getByLabel("Steam's log file").setInputFiles(file(log));
      await expect(dlg).toContainText("Read 3 licences");
      expect(await sideways(page)).toEqual([0, 0]);
      await shot(page, `look-${look}-${theme}-${contrast}-${width}-review`);
    });
  }
}

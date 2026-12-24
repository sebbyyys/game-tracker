/** Round 49: split a run in two and merge it with the one before, each with one Undo. Makes its own games and deletes them. */
import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { lowContrast } from "./contrast-helpers.ts";

test.use({ viewport: { width: 1280, height: 900 } });
const H = { "x-gt-client": "e2e" };
const STAMP = Date.now();
const LOOKS = ["classic", "midnight", "lamplight", "handheld"] as const;
const made: number[] = [];

async function post(request: APIRequestContext, path: string, data: object) {
  const res = await request.post(path, { headers: H, data });
  expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
  return res.json();
}

/** A run being played: two sessions and a note in January, two sessions and a note in March. */
async function playing(request: APIRequestContext, name: string): Promise<number> {
  const id = (await post(request, "api/games", { title: `Zz e2e split ${name} ${STAMP}` })).result.id as number;
  made.push(id);
  const pt = (await post(request, `api/games/${id}/start`, { target: "Main", startedOn: "2025-01-05", mode: "new" })).result.playthrough.id as number;
  for (const [playedOn, duration] of [["2025-01-05", "2h"], ["2025-01-12", "1h"], ["2025-03-01", "3h"], ["2025-03-02", "1h"]]) {
    await post(request, `api/playthroughs/${pt}/sessions`, { playedOn, duration });
  }
  await post(request, `api/playthroughs/${pt}/notes`, { notedOn: "2025-01-05", text: "Zz found the lantern" });
  await post(request, `api/playthroughs/${pt}/notes`, { notedOn: "2025-03-01", text: "Zz came back to it" });
  return id;
}

test.afterAll(async ({ request }) => {
  for (const id of made.splice(0)) await request.delete(`api/games/${id}`, { headers: H });
});

async function runsTab(page: Page, id: number) {
  await page.goto(`playing?game=${id}`);
  await page.getByRole("tab", { name: "Runs" }).click();
  await expect(card(page, 1)).toBeVisible();
}
const card = (page: Page, n: number) => page.getByRole("tabpanel").getByRole("region", { name: `Run ${n}`, exact: true });
const moreButton = (page: Page, n: number) => card(page, n).getByRole("button", { name: `More actions for Run ${n}` });
const item = (page: Page, name: string) => page.getByRole("menuitem", { name });
const dialog = (page: Page, name: string) => page.getByRole("dialog", { name });
const parts = (d: Locator, name: string) => d.getByRole("list", { name }).getByRole("listitem");
const toast = (page: Page, text: string) => page.locator(".toast").filter({ hasText: text }).last();
const undo = (page: Page, text: string) => toast(page, text).getByRole("button", { name: "Undo" }).click();

/** Opens a dialog from a run's "More" menu and waits for it to have arrived. */
async function open(page: Page, n: number, action: "Split run" | "Merge with previous run") {
  await moreButton(page, n).click();
  await item(page, action).click();
  const d = dialog(page, action === "Split run" ? "Split run" : "Merge runs");
  await expect(d).toBeVisible();
  await d.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
  return d;
}

test("split a run, see both parts first, undo it, then merge two runs and undo that", async ({ page, request }) => {
  const id = await playing(request, "both");
  await runsTab(page, id);
  await expect(card(page, 1).locator(".rn-time")).toHaveText("7h 00m");
  await moreButton(page, 1).click();
  await expect(item(page, "Split run")).toBeVisible();
  await expect(item(page, "Merge with previous run")).toHaveCount(0); // nothing before the first run
  await item(page, "Split run").click();

  const split = dialog(page, "Split run");
  const on = split.getByLabel("The second run starts on");
  await expect(on).toBeFocused();
  await expect(on).toHaveValue("2025-03-02");
  await expect(on).toHaveAttribute("min", "2025-01-05");
  await expect(on).toHaveAttribute("max", "2025-03-02");
  await on.fill("2025-03-01");
  const two = parts(split, "The two runs after the split");
  await expect(two).toHaveText([/Run 1\s*Stopped\s*3h 00m.*ended 12 Jan 2025.*2 sessions, 1 note$/, /Run 2\s*Playing\s*4h 00m\s*Started 1 Mar 2025.*2 sessions, 1 note$/]);
  await split.getByRole("combobox", { name: "How the first run ended" }).click();
  await page.getByRole("option", { name: "Shelved" }).click();
  await expect(two.first()).toContainText("Shelved");

  await on.fill("2025-04-01");
  await expect(split).toContainText("There is no session on or after that day for the second run.");
  await expect(split.getByRole("button", { name: "Split run" })).toBeDisabled();
  await on.fill("2025-03-01");
  await split.getByRole("button", { name: "Split run" }).click();
  await expect(toast(page, "split in two.")).toBeVisible();
  await expect(split).toHaveCount(0);
  await expect(card(page, 1)).toContainText("Shelved");
  await expect(card(page, 1).locator(".rn-time")).toHaveText("3h 00m");
  await expect(card(page, 2).locator(".rn-time")).toHaveText("4h 00m");

  await undo(page, "split in two.");
  await expect(card(page, 2)).toHaveCount(0);
  await expect(card(page, 1).locator(".rn-time")).toHaveText("7h 00m");

  const again = await open(page, 1, "Split run");
  await again.getByLabel("The second run starts on").fill("2025-03-01");
  await again.getByRole("button", { name: "Split run" }).click();
  await expect(card(page, 2)).toBeVisible();

  const merge = await open(page, 2, "Merge with previous run");
  await expect(parts(merge, "The merged run")).toHaveText([/Run 1\s*Playing\s*7h 00m.*4 sessions, 2 notes$/]);
  await merge.getByRole("button", { name: "Merge runs" }).click();
  await expect(toast(page, "merged.")).toBeVisible();
  await expect(card(page, 2)).toHaveCount(0);
  await expect(card(page, 1).locator(".rn-time")).toHaveText("7h 00m");

  await undo(page, "merged.");
  await expect(card(page, 2).locator(".rn-time")).toHaveText("4h 00m");
  await expect(card(page, 1).locator(".rn-time")).toHaveText("3h 00m");
});

test("a first part that ended completed stays its own run", async ({ page, request }) => {
  await runsTab(page, await playing(request, "done"));
  const split = await open(page, 1, "Split run");
  await split.getByLabel("The second run starts on").fill("2025-03-01");
  await split.getByRole("combobox", { name: "How the first run ended" }).click();
  await page.getByRole("option", { name: "Completed" }).click();
  const done = split.getByLabel("Completed on");
  await expect(done).toHaveValue("2025-01-12");
  await done.fill("2025-03-02");
  await expect(split).toContainText("The first run has to be completed by the day the second one starts.");
  await done.fill("2025-02-01");
  await expect(parts(split, "The two runs after the split").first()).toContainText("Completed");
  await split.getByRole("button", { name: "Split run" }).click();
  await expect(card(page, 1)).toContainText("Completed");
  await moreButton(page, 2).click();
  await expect(item(page, "Split run")).toBeVisible();
  await expect(item(page, "Merge with previous run")).toHaveCount(0);
});

test("works from the keyboard, and Escape closes only the dialog", async ({ page, request }) => {
  const id = await playing(request, "keys");
  await runsTab(page, id);
  await moreButton(page, 1).focus();
  await page.keyboard.press("Enter");
  await expect(item(page, "Split run")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog(page, "Split run").getByLabel("The second run starts on")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog(page, "Split run")).toHaveCount(0);
  await expect(moreButton(page, 1)).toBeFocused();
  expect(page.url()).toContain(`game=${id}`);
});

/** How far a control can be tapped around its centre, width and height. */
const hitSize = (el: Locator) =>
  el.evaluate((node) => {
    node.scrollIntoView({ block: "center" });
    const r = node.getBoundingClientRect();
    const [x, y] = [r.x + r.width / 2, r.y + r.height / 2];
    const reach = (dx: number, dy: number) => {
      let n = 0;
      while (n < 30 && node.contains(document.elementFromPoint(x + dx * (n + 1), y + dy * (n + 1)))) n++;
      return n;
    };
    return [reach(-1, 0) + reach(1, 0) + 1, reach(0, -1) + reach(0, 1) + 1];
  });

test("fits at phone and desktop width in every look, with big enough targets", async ({ page, request }) => {
  test.setTimeout(120_000);
  const id = await playing(request, "narrow");
  const pt = (await (await request.get(`api/games/${id}`)).json()).playthroughs[0].id as number;
  await post(request, `api/playthroughs/${pt}/split`, { date: "2025-03-01", earlier: { ended: "shelved" } });
  const noSideScroll = async (what: string) => {
    const over = await page.evaluate(() =>
      [document.documentElement, ...document.querySelectorAll<HTMLElement>(".dw-scroll, .rn, dialog[open] .db, .menu")].map((e) => e.scrollWidth - e.clientWidth),
    );
    expect(Math.max(...over), `${what}: ${over.join(", ")}`).toBeLessThanOrEqual(0);
  };
  for (const style of LOOKS) {
    await page.addInitScript((s) => localStorage.setItem("gt-style", s), style);
    for (const size of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
      await page.setViewportSize(size);
      await runsTab(page, id);
      await expect(page.locator("html")).toHaveAttribute("data-style", style);
      const phone = size.width <= 760;
      for (const action of ["Split run", "Merge with previous run"] as const) {
        const where = `${style} at ${size.width}, ${action}`;
        if (phone) {
          const [w, h] = await hitSize(moreButton(page, 2));
          expect(Math.min(w!, h!), `${where}, More: ${w} x ${h}`).toBeGreaterThanOrEqual(44);
        }
        const d = await open(page, 2, action);
        await noSideScroll(where);
        if (phone) {
          const button = d.getByRole("button", { name: action === "Split run" ? "Split run" : "Merge runs" });
          const [w, h] = await hitSize(button);
          expect(Math.min(w!, h!), `${where}, button: ${w} x ${h}`).toBeGreaterThanOrEqual(36);
        }
        await d.getByRole("button", { name: "Cancel" }).click();
        await expect(d).toHaveCount(0);
      }
    }
  }
});

for (const theme of ["dark", "light"]) {
  test(`${theme}, contrast high: both dialogs are easy to read`, async ({ page, request }) => {
    const id = await playing(request, `contrast ${theme}`);
    const pt = (await (await request.get(`api/games/${id}`)).json()).playthroughs[0].id as number;
    await post(request, `api/playthroughs/${pt}/split`, { date: "2025-03-01", earlier: { ended: "shelved" } });
    await page.addInitScript((t) => {
      localStorage.setItem("gt-theme", t);
      localStorage.setItem("gt-contrast", "high");
    }, theme);
    await runsTab(page, id);
    await expect(page.locator("html")).toHaveAttribute("data-contrast", "more");
    for (const action of ["Split run", "Merge with previous run"] as const) {
      const d = await open(page, 2, action);
      expect.soft(await lowContrast(page, 7, "dialog[open]"), action).toEqual([]);
      await d.getByRole("button", { name: "Cancel" }).click();
    }
  });
}

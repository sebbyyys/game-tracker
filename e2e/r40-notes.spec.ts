/** Round 40: dated notes and the area history on a run, the timeline marks and "Add note". Makes its own games and deletes them. */
import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";

test.use({ viewport: { width: 1280, height: 900 } });
const H = { "x-gt-client": "e2e" };
const STAMP = Date.now();
const LOOKS = ["classic", "midnight", "lamplight", "handheld"] as const;

const made: number[] = [];
type Made = { id: number; pt: number; title: string };
/** A run being played, with nothing written yet. */
let fresh: Made;
/** A run being played with six notes (one from before it started) and a logged day. */
let many: Made;
/** A run being played whose Area box changes. */
let area: Made;
/** Finished without ever being played in the app, so there is no run to write on. */
let done: Made;

async function post(request: APIRequestContext, path: string, data: object) {
  const res = await request.post(path, { headers: H, data });
  expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
  return res.json();
}
async function patch(request: APIRequestContext, path: string, data: object) {
  const res = await request.patch(path, { headers: H, data });
  expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
}
async function game(request: APIRequestContext, name: string): Promise<Made> {
  const title = `Zz e2e notes ${name} ${STAMP}`;
  const id = (await post(request, "api/games", { title })).result.id as number;
  made.push(id);
  return { id, pt: 0, title };
}
async function started(request: APIRequestContext, name: string): Promise<Made> {
  const g = await game(request, name);
  g.pt = (await post(request, `api/games/${g.id}/start`, { target: "Main", startedOn: "2026-05-01", mode: "new" })).result.playthrough.id;
  return g;
}
const journal = async (request: APIRequestContext, g: Made) => (await (await request.get(`api/games/${g.id}`)).json()).playthroughs[0].journal as { id: number; kind: string; text: string }[];

test.beforeAll(async ({ request }) => {
  fresh = await started(request, "fresh");
  many = await started(request, "many");
  area = await started(request, "area");
  done = await game(request, "done");
  await post(request, `api/games/${done.id}/complete`, { startedOn: null, completedOn: "2026-02-01" });
  await post(request, `api/playthroughs/${many.pt}/sessions`, { playedOn: "2026-05-02", duration: "1h" });
  for (const [notedOn, text] of [
    ["2026-04-01", "Zz bought it in the sale"],
    ["2026-05-02", "Zz found the hidden door"],
    ["2026-05-03", "Zz beat the second boss"],
    ["2026-05-04", "Zz changed the build"],
    ["2026-05-05", "Zz two things:\nthe map and the key"],
  ]) await post(request, `api/playthroughs/${many.pt}/notes`, { notedOn, text });
  // One Area entry, moved back so that a change made today gets its own row.
  await patch(request, `api/playthroughs/${area.pt}`, { currentArea: "Zz Caves" });
  await patch(request, `api/run-notes/${(await journal(request, area))[0]!.id}`, { notedOn: "2026-05-02" });
});

test.afterAll(async ({ request }) => {
  for (const id of made.splice(0)) await request.delete(`api/games/${id}`, { headers: H });
});

async function runsTab(page: Page, g: Made) {
  await page.goto(`playing?game=${g.id}`);
  await page.getByRole("tab", { name: "Runs" }).click();
  const card = page.getByRole("tabpanel").getByRole("region", { name: "Run 1", exact: true });
  await expect(card).toBeVisible();
  return card;
}
const toast = (page: Page, text: string) => page.locator(".toast").filter({ hasText: text }).last();
const entries = (card: Locator, name: "Notes" | "Where you've been") => card.getByRole("region", { name }).getByRole("listitem");
/** Today, as the form offers it. */
const offered = (card: Locator) => card.getByLabel("Date", { exact: true }).inputValue();

test("add a note with Ctrl+Enter, edit it, delete it and undo", async ({ page }) => {
  const card = await runsTab(page, fresh);
  await expect(card.getByRole("region", { name: "Notes" })).toHaveCount(0);
  const add = card.getByRole("button", { name: "Add note" });
  await add.click();
  const text = card.getByLabel("Note", { exact: true });
  await expect(text).toBeFocused();
  await expect(add).toHaveCount(0);
  const save = card.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeDisabled();
  const today = await offered(card);
  await expect(card.getByLabel("Date", { exact: true })).toHaveAttribute("max", today);
  await text.fill("Zz first line\nZz second line");
  await card.getByLabel("Date", { exact: true }).fill("2099-01-01");
  await expect(save).toBeDisabled(); // no future dates
  await card.getByLabel("Date", { exact: true }).fill(today);
  await text.press("Control+Enter");
  await expect(toast(page, "Note added.")).toBeVisible();
  const rows = entries(card, "Notes");
  await expect(rows).toHaveCount(1);
  await expect(rows.locator("p")).toHaveText("Zz first line\nZz second line", { useInnerText: true });
  await expect(add).toBeFocused();

  await rows.getByRole("button", { name: /^Edit note of / }).click();
  await expect(text).toHaveValue("Zz first line\nZz second line");
  await text.fill("Zz rewritten");
  await card.getByLabel("Date", { exact: true }).fill("2026-05-02");
  await save.click();
  await expect(toast(page, "Note saved.")).toBeVisible();
  await expect(rows).toContainText(["2 May 2026"]);
  await expect(rows.locator("p")).toHaveText("Zz rewritten");
  await expect(rows.getByRole("button", { name: "Edit note of 2 May 2026" })).toBeFocused();

  await rows.getByRole("button", { name: "Delete note of 2 May 2026" }).click();
  await expect(toast(page, "Note deleted.")).toBeVisible();
  await expect(card.getByRole("region", { name: "Notes" })).toHaveCount(0);
  await toast(page, "Note deleted.").getByRole("button", { name: "Undo" }).click();
  await expect(rows.locator("p")).toHaveText("Zz rewritten");
});

test("newest first; three show, then all of them", async ({ page }) => {
  const card = await runsTab(page, many);
  const rows = entries(card, "Notes");
  await expect(rows.locator("p")).toHaveText(["Zz two things:\nthe map and the key", "Zz changed the build", "Zz beat the second boss"], { useInnerText: true });
  const all = card.getByRole("button", { name: "Show all 5" });
  await expect(all).toHaveAttribute("aria-expanded", "false");
  await all.click();
  await expect(rows).toHaveCount(5);
  await expect(rows.last()).toContainText("1 Apr 2026");
  await card.getByRole("button", { name: "Show fewer" }).click();
  await expect(rows).toHaveCount(3);
});

test("the timeline marks the day and lists the note; a day before the run is only in the list", async ({ page }) => {
  const card = await runsTab(page, many);
  const day = card.getByRole("button", { name: /^2 May 2026: 1h 00m, 1 note/ });
  await day.scrollIntoViewIfNeeded();
  await expect(day.locator(".rt-mark")).toHaveCount(1);
  await expect(card.locator('.rt-day[data-date="2026-05-01"] .rt-mark')).toHaveCount(0);
  await expect(card.locator('.rt-day[data-date="2026-04-01"]')).toHaveCount(0);
  await day.click();
  const list = card.getByRole("region", { name: "Sessions on 2 May 2026" });
  await expect(list).toContainText("Zz found the hidden door");
});

test("an Area change shows up in Where you've been; entries can be edited and deleted", async ({ page }) => {
  const card = await runsTab(page, area);
  const rows = entries(card, "Where you've been");
  await expect(rows).toHaveText([/2 May 2026\s*Zz Caves\s*Now/]);

  await page.getByRole("tab", { name: "Edit" }).click();
  const box = page.getByLabel("Area", { exact: true });
  await box.fill("Zz Tower");
  await box.press("Enter");
  await expect(toast(page, "Updated the area")).toBeVisible();
  await page.getByRole("tab", { name: "Runs" }).click();
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("Zz Tower");
  await expect(rows.first()).toContainText("Now");
  await expect(rows.last()).not.toContainText("Now");

  await rows.first().getByRole("button", { name: /^Edit area entry of / }).click();
  await card.getByLabel("Area", { exact: true }).fill("Zz Tower top");
  await card.getByRole("button", { name: "Save", exact: true }).click();
  await expect(toast(page, "Area entry saved.")).toBeVisible();
  await expect(rows.first()).toContainText("Zz Tower top");
  await expect(rows.first()).not.toContainText("Now"); // the Area box still says something else

  await card.getByRole("button", { name: "Delete area entry of 2 May 2026" }).click();
  await expect(rows).toHaveCount(1);
  await expect(toast(page, "Area entry deleted.")).toBeVisible();
  await toast(page, "Area entry deleted.").getByRole("button", { name: "Undo" }).click();
  await expect(rows).toHaveCount(2);
});

test("Esc closes the form and keeps the game open", async ({ page }) => {
  const card = await runsTab(page, many);
  const add = card.getByRole("button", { name: "Add note" });
  await add.click();
  await page.keyboard.press("Escape");
  await expect(card.getByLabel("Note", { exact: true })).toHaveCount(0);
  await expect(add).toBeFocused();
  const edit = card.getByRole("button", { name: "Edit note of 5 May 2026" });
  await edit.click();
  await card.getByLabel("Note", { exact: true }).press("Escape");
  await expect(edit).toBeFocused();
  await expect(card).toBeVisible();
  expect(page.url()).toContain(`game=${many.id}`);
});

test("Add note from the row menu and from Overview opens the form, once", async ({ page }) => {
  await page.goto("playing");
  await page.locator(`[data-game-id="${fresh.id}"]`).first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Add note…" }).click();
  const panel = page.getByRole("tabpanel");
  await expect(page.getByRole("tab", { name: "Runs" })).toHaveAttribute("aria-selected", "true");
  await expect(panel.getByLabel("Note", { exact: true })).toBeFocused();
  // Coming back to the tab later doesn't open it again.
  await page.getByRole("tab", { name: "Overview" }).click();
  await page.getByRole("tab", { name: "Runs" }).click();
  await expect(panel.getByRole("region", { name: "Run 1", exact: true })).toBeVisible();
  await expect(panel.getByLabel("Note", { exact: true })).toHaveCount(0);

  await page.getByRole("tab", { name: "Overview" }).click();
  await panel.getByRole("button", { name: "Add note" }).click();
  await expect(page.getByRole("tab", { name: "Runs" })).toHaveAttribute("aria-selected", "true");
  await expect(panel.getByLabel("Note", { exact: true })).toBeFocused();
});

test("a game that was only marked completed has nowhere to write, and says nothing about it", async ({ page }) => {
  await page.goto(`completed?game=${done.id}`);
  await page.getByRole("tab", { name: "Runs" }).click();
  const panel = page.getByRole("tabpanel");
  await expect(panel.getByRole("region", { name: "Run 1", exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Add note" })).toHaveCount(0);
  await expect(panel).not.toContainText(/note/i);
});

/** How far a control can be tapped around its centre, width and height (the hit area may be larger than what is drawn). */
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

for (const style of LOOKS) {
  test(`${style}: fits at phone and desktop width, with big enough targets`, async ({ page }) => {
    await page.addInitScript((s) => {
      localStorage.setItem("gt-style", s);
      localStorage.setItem("gt-theme", "dark");
    }, style);
    for (const size of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
      await page.setViewportSize(size);
      const card = await runsTab(page, many);
      await expect(page.locator("html")).toHaveAttribute("data-style", style);
      const noSideScroll = async (what: string) => {
        const over = await page.evaluate(() =>
          [document.documentElement, ...document.querySelectorAll<HTMLElement>(".dw-scroll, .rn, .rn-jr-form")].map((e) => e.scrollWidth - e.clientWidth),
        );
        expect(Math.max(...over), `${style} at ${size.width} ${what}: ${over.join(", ")}`).toBeLessThanOrEqual(0);
      };
      const bigEnough = async (...els: Locator[]) => {
        if (size.width > 760) return;
        for (const el of els) {
          const [w, h] = await hitSize(el);
          expect(Math.min(w!, h!), `${style} ${await el.evaluate((e) => e.outerHTML.slice(0, 120))}: ${w} x ${h}`).toBeGreaterThanOrEqual(44);
        }
      };
      await noSideScroll("list");
      await bigEnough(card.getByRole("button", { name: "Add note" }), card.getByRole("button", { name: "Show all 5" }), card.getByRole("button", { name: "Edit note of 5 May 2026" }), card.getByRole("button", { name: "Delete note of 5 May 2026" }));
      await card.getByRole("button", { name: "Add note" }).click();
      const text = card.getByLabel("Note", { exact: true });
      await text.fill(`Zz ${"averylongwordwithnobreaks".repeat(6)}`);
      await noSideScroll("form");
      await bigEnough(card.getByLabel("Date", { exact: true }), card.getByRole("button", { name: "Save", exact: true }), card.getByRole("button", { name: "Cancel", exact: true }));
      if (size.width <= 760) expect(await text.evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(16);
    }
  });
}

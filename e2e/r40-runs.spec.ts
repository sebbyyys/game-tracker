/** Round 40: the achievements earned in each run, and two runs side by side. Makes its own games and deletes them. */
import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { pickOption } from "./select-helpers.ts";

test.use({ viewport: { width: 1280, height: 900 } });
const H = { "x-gt-client": "e2e" };
const STAMP = Date.now();
const LOOKS = ["classic", "midnight", "lamplight", "handheld"] as const;

const made: number[] = [];
/** Two finished runs: the first has no start date, the second was played in the app. It is a Steam game. */
let two = 0;
/** Three finished runs and one being played. */
let three = 0;
/** One run only. */
let one = 0;

async function post(request: APIRequestContext, path: string, data: object) {
  const res = await request.post(path, { headers: H, data });
  expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
  return res.json();
}
async function game(request: APIRequestContext, data: object): Promise<number> {
  const id = (await post(request, "api/games", data)).result.id as number;
  made.push(id);
  return id;
}
const finish = (request: APIRequestContext, id: number, data: object) => post(request, `api/games/${id}/complete`, data);
async function play(request: APIRequestContext, id: number, startedOn: string, sessions: [string, string][] = []) {
  const pt = (await post(request, `api/games/${id}/start`, { target: "Main", startedOn, mode: "new" })).result.playthrough.id as number;
  for (const [playedOn, duration] of sessions) await post(request, `api/playthroughs/${pt}/sessions`, { playedOn, duration });
}

test.beforeAll(async ({ request }) => {
  two = await game(request, { title: `Zz e2e compare ${STAMP}`, steamAppId: 900_000_000 + (STAMP % 90_000_000) });
  await finish(request, two, { startedOn: null, completedOn: "2026-03-10", playedMin: "10h", score: 8, notes: "First time through, took it slow." });
  await play(request, two, "2026-05-01", [["2026-05-01", "2h"], ["2026-05-02", "1h"]]);
  await finish(request, two, { completedOn: "2026-05-20", score: 9, notes: "Quicker the second time round." });
  // Run 1 (no start date) takes everything up to 10 March, run 2 is 1 to 20 May, and 1 April is in neither.
  const unlocked: [string, string, number][] = [
    ["Zz First Steps", "2026-03-01", 61.5],
    ["Zz Second Wind", "2026-03-02", 20],
    ["Zz Sharp Eye", "2026-03-05", 4.2],
    ["Zz In Between", "2026-04-01", 30],
    ["Zz Old Friend", "2026-05-03", 12],
    ["Zz Last One", "2026-05-10", 8],
  ];
  for (const [name, unlockedOn, rarityPct] of unlocked) await post(request, "api/achievements", { gameId: two, name, description: "Made up for a test.", status: "Unlocked", unlockedOn, rarityPct });

  three = await game(request, { title: `Zz e2e three runs ${STAMP}` });
  await finish(request, three, { startedOn: null, completedOn: "2026-02-01", score: 6 });
  await play(request, three, "2026-04-01");
  await finish(request, three, { completedOn: "2026-04-10", score: 7 });
  await play(request, three, "2026-05-01");
  await finish(request, three, { completedOn: "2026-05-10", score: 8 });
  await play(request, three, "2026-06-01");
  // One unlocked between two runs and one with no date: neither belongs to a run.
  await post(request, "api/achievements", { gameId: three, name: "Zz Between Runs", status: "Unlocked", unlockedOn: "2026-03-01" });
  await post(request, "api/achievements", { gameId: three, name: "Zz No Date", status: "Unlocked" });

  one = await game(request, { title: `Zz e2e one run ${STAMP}` });
  await finish(request, one, { startedOn: null, completedOn: "2026-02-01" });
});

test.afterAll(async ({ request }) => {
  for (const id of made.splice(0)) await request.delete(`api/games/${id}`, { headers: H });
});

async function runsTab(page: Page, id: number) {
  await page.goto(`completed?game=${id}`);
  await page.getByRole("tab", { name: "Runs" }).click();
  const panel = page.getByRole("tabpanel");
  await expect(panel.getByRole("region", { name: "Run 1", exact: true })).toBeVisible();
  return panel;
}
const cells = (table: Locator, name: string) => table.getByRole("row").filter({ has: table.page().getByRole("rowheader", { name, exact: true }) }).getByRole("cell");

test("each run lists the achievements unlocked during it", async ({ page }) => {
  const panel = await runsTab(page, two);
  const first = panel.getByRole("region", { name: "Run 1", exact: true });
  const second = panel.getByRole("region", { name: "Run 2", exact: true });
  await expect(first).toContainText("3 achievements in this run");
  await expect(first.locator(".rn-rarest")).toContainText("Zz Sharp Eye");
  await expect(first.locator(".rn-rarest")).toContainText("4.2% of players have it");
  const miles = first.locator(".rn-miles > div");
  await expect(miles).toHaveText([/First achievement\s*Zz First Steps\s*1 Mar 2026/, /Half of all achievements\s*Zz Sharp Eye\s*5 Mar 2026/]);
  await expect(second).toContainText("2 achievements in this run");
  await expect(second.locator(".rn-miles > div")).toHaveText([/Every achievement\s*Zz Last One\s*10 May 2026/]);
  await expect(panel).toContainText("1 achievement was unlocked outside these runs.");

  const all = first.getByRole("button", { name: "Show all 3" });
  await expect(all).toHaveAttribute("aria-expanded", "false");
  await all.click();
  await expect(first.getByRole("button", { name: "Hide the list" })).toHaveAttribute("aria-expanded", "true");
  const rows = first.getByRole("list", { name: "Achievements in Run 1" }).getByRole("listitem");
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText("Zz First Steps");
  await expect(rows.first()).toContainText("Unlocked 1 Mar");
  await expect(rows.last()).toContainText("4.2% of players");
  await expect(rows.getByRole("button")).toHaveCount(0); // a list to read: no star, no lock
});

test("compare two runs: numbers, differences, reviews and the Steam note, with nothing to pick", async ({ page }) => {
  const panel = await runsTab(page, two);
  await expect(panel.getByRole("table")).toHaveCount(0);
  await panel.getByRole("button", { name: "Compare runs" }).click();
  await expect(panel.getByRole("button", { name: "Hide comparison" })).toHaveAttribute("aria-expanded", "true");
  const cmp = panel.getByRole("region", { name: "Compare runs" });
  await expect(cmp.getByRole("combobox")).toHaveCount(0);
  const table = cmp.getByRole("table", { name: "Run 2 compared with Run 1" });
  await expect(cells(table, "How it ended")).toHaveText(["Completed", "Completed", ""]);
  await expect(cells(table, "Started")).toHaveText(["Unknown", "1 May 2026", ""]);
  await expect(cells(table, "Ended")).toHaveText(["10 Mar 2026", "20 May 2026", ""]);
  await expect(cells(table, "Time played")).toHaveText(["10h 00m", "3h 00m", "7h 00m less"]);
  await expect(cells(table, "Days from start to end")).toHaveText(["Unknown", "20", ""]);
  await expect(cells(table, "Days played")).toHaveText(["Unknown", "2", ""]);
  await expect(cells(table, "Average session")).toHaveText(["Unknown", "1h 30m", ""]);
  await expect(cells(table, "Score")).toHaveText(["8/10", "9/10", "1 higher"]);
  await expect(cells(table, "Achievements")).toHaveText(["3", "2", "1 fewer"]);
  await expect(cmp).not.toContainText("Scores:"); // two scores are already in the table
  await expect(cmp).toContainText("Steam unlocks each achievement once, so a replay usually shows fewer.");
  await expect(cmp).toContainText("First time through, took it slow.");
  await expect(cmp).toContainText("Quicker the second time round.");
  await panel.getByRole("button", { name: "Hide comparison" }).click();
  await expect(panel.getByRole("table")).toHaveCount(0);
});

test("the last two runs come first; others can be picked, never the same one twice", async ({ page }) => {
  const panel = await runsTab(page, three);
  await panel.getByRole("button", { name: "Compare runs" }).click();
  const cmp = panel.getByRole("region", { name: "Compare runs" });
  const a = cmp.getByLabel("First run");
  const b = cmp.getByLabel("Second run");
  await expect(a).toHaveText("Run 3");
  await expect(b).toHaveText("Run 4");
  const table = cmp.getByRole("table");
  await expect(cells(table, "Ended")).toHaveText(["10 May 2026", "Still playing", ""]);
  await expect(cells(table, "Score")).toHaveText(["8/10", "Unknown", ""]);
  await expect(cells(table, "Achievements")).toHaveText(["0", "0", "Same"]);
  await expect(panel).toContainText("1 achievement was unlocked outside these runs. 1 has no unlock date.");
  // No sessions: that row is left out.
  await expect(table.getByRole("rowheader", { name: "Days played" })).toHaveCount(0);
  await expect(cmp).not.toContainText("Steam unlocks");
  await expect(cmp).toContainText("Scores: Run 1: 6/10, Run 2: 7/10, Run 3: 8/10");

  await a.click();
  await expect(page.getByRole("option", { name: "Run 4" })).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
  await expect(cmp).toBeVisible(); // Escape closed the list only
  await pickOption(page, a, "Run 1");
  await expect(cmp.getByRole("table", { name: "Run 4 compared with Run 1" })).toBeVisible();
  await pickOption(page, b, "Run 2");
  await expect(cells(cmp.getByRole("table"), "Score")).toHaveText(["6/10", "7/10", "1 higher"]);
  await b.click();
  await expect(page.getByRole("option", { name: "Run 1" })).toHaveAttribute("aria-disabled", "true");
});

test("one run: no compare button and no hint", async ({ page }) => {
  const panel = await runsTab(page, one);
  await expect(panel.getByRole("button", { name: /Compare/ })).toHaveCount(0);
  await expect(panel).not.toContainText(/compare/i);
  await expect(panel.locator(".rn-earned")).toHaveCount(0);
  await expect(panel).not.toContainText("outside these runs");
});

for (const style of LOOKS) {
  test(`${style}: fits at phone and desktop width`, async ({ page }) => {
    await page.addInitScript((s) => {
      localStorage.setItem("gt-style", s);
      localStorage.setItem("gt-theme", "dark");
    }, style);
    for (const size of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
      await page.setViewportSize(size);
      const panel = await runsTab(page, two);
      await expect(page.locator("html")).toHaveAttribute("data-style", style);
      await panel.getByRole("button", { name: "Compare runs" }).click();
      await panel.getByRole("button", { name: "Show all 3" }).click();
      await expect(panel.getByRole("table")).toBeVisible();
      const over = await page.evaluate(() =>
        [document.documentElement, ...document.querySelectorAll<HTMLElement>(".dw-scroll, .rn-cmp, .rn-earned")].map((e) => e.scrollWidth - e.clientWidth),
      );
      expect(Math.max(...over), `${style} at ${size.width}: ${over.join(", ")}`).toBeLessThanOrEqual(0);
      // Each achievement row is one line of parts: the icon sits beside the name, not under it.
      const row = panel.getByRole("list", { name: "Achievements in Run 1" }).getByRole("listitem").first();
      const [mark, text] = await Promise.all([row.locator(".tg-state").boundingBox(), row.locator(".tg-body").boundingBox()]);
      const icon = await row.locator(".ach-ico, .tg-ph").boundingBox();
      expect(icon!.x).toBeGreaterThan(mark!.x);
      expect(icon!.x).toBeLessThan(text!.x);
      expect(icon!.y).toBeLessThan(text!.y + text!.height);
    }
  });
}

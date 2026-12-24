/**
 * Round 50: the Playing habits card and the usual week behind "Hours played per week". The game and play days it needs
 * are made here and removed again; the sentence, band and thin-history cases answer the request themselves, so they don't
 * depend on what the instance holds. Needs AUTH_MODE=none.
 */
import { expect, test, type Page } from "@playwright/test";
import { lowContrast } from "./contrast-helpers.ts";

const H = { "x-gt-client": "e2e" };
const STAMP = Date.now() % 100_000;
const LOOKS = ["classic", "midnight", "lamplight", "handheld"] as const;
type Look = (typeof LOOKS)[number];
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const now = new Date();
/** Days from today, as a local YYYY-MM-DD. */
const fromToday = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n, 12).toLocaleDateString("sv");

let game = 0;

test.beforeAll(async ({ request }) => {
  const res = await request.post("api/games", { headers: H, data: { title: `Zz e2e ${STAMP} played every week`, status: "backlog", owned: true } });
  expect(res.ok()).toBeTruthy();
  game = ((await res.json()) as { result: { id: number } }).result.id;
  const started = await request.post(`api/games/${game}/start`, { headers: H, data: { target: "Main", startedOn: fromToday(-80) } });
  const run = ((await started.json()) as { result: { playthrough: { id: number } } }).result.playthrough.id;
  for (let i = 1; i <= 10; i++) expect((await request.post(`api/playthroughs/${run}/sessions`, { headers: H, data: { minutes: 90, playedOn: fromToday(-7 * i) } })).ok()).toBeTruthy();
});
test.afterAll(async ({ request }) => {
  if (game) await request.delete(`api/games/${game}`, { headers: H });
});

const weekdays = (minutes: number[]) => minutes.map((m) => ({ minutes: m, played: m ? 10 : 0, days: 52 }));
const HABITS = {
  weeks: 52,
  usual: { from: 240, to: 540 },
  lately: { perWeek: 380, against: "within" },
  weekdaysFrom: "2025-12-25",
  weekdays: weekdays([20, 0, 35, 30, 45, 140, 95]),
  favourite: 5,
};
const SENTENCE = "A usual week is 4h to 9h. Lately you average 6h 20m, which is about usual. You play most on Saturdays.";

async function mockHabits(page: Page, habits: () => object) {
  await page.route(
    (u) => u.pathname.endsWith("/api/stats/insights"),
    async (r) => {
      const res = await r.fetch();
      await r.fulfill({ response: res, json: { ...((await res.json()) as object), habits: habits() } });
    },
  );
}

/** A look, and unless `panels` is empty, those cards switched on. Each test has its own browser, so nothing is left behind. */
async function look(page: Page, style: Look, { panels = ["habits", "hoursweek"], theme = "dark", contrast = "" } = {}) {
  await page.addInitScript(
    ([style, theme, contrast, panels]) => {
      localStorage.setItem("gt-style", style as string);
      localStorage.setItem("gt-theme", theme as string);
      if (contrast) localStorage.setItem("gt-contrast", contrast as string);
      const key = style === "classic" ? "gt.dashboard.layout" : `gt.dashboard.layout.${style}`;
      if ((panels as string[]).length) localStorage.setItem(key, JSON.stringify({ vis: Object.fromEntries((panels as string[]).map((p) => [p, true])) }));
    },
    [style, theme, contrast, panels] as const,
  );
}

const card = (page: Page, name: string) => page.locator(".home .chart-card", { has: page.getByRole("heading", { name, exact: true }) });
const habitsCard = (page: Page) => card(page, "Playing habits");
const weeklyCard = (page: Page) => card(page, "Hours played per week");
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("the card is off until added, and counts the instance's play days", async ({ page }) => {
  await look(page, "classic", { panels: [] });
  await page.goto("./");
  await expect(page.getByRole("button", { name: "Edit dashboard" })).toBeVisible();
  await expect(habitsCard(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Edit dashboard" }).click();
  await page.getByRole("button", { name: "Add chart" }).click();
  await page.getByRole("menuitem", { name: "Playing habits" }).click();
  await page.getByRole("button", { name: "Done" }).click();

  const habits = habitsCard(page);
  await expect(habits.locator(".chart-sub")).toContainText(/usual week|full weeks of play time/i);
  await expect(habits.locator(".sm .row")).toHaveCount(7);
  await expect(habits.locator(".sm .row .lbl")).toHaveText(DAYS.map((d) => new RegExp(`^${d}`)));
  await page.reload();
  await expect(habits.locator(".sm .row")).toHaveCount(7);
});

test("the sentence, the seven bars, the table and the keyboard", async ({ page }) => {
  await look(page, "classic");
  await mockHabits(page, () => HABITS);
  await page.goto("./");

  const habits = habitsCard(page);
  await expect(habits.locator(".chart-sub")).toHaveText(SENTENCE);
  await expect(habits.locator(".sm .row .lbl")).toHaveText(DAYS.map((d) => (d === "Saturday" ? "Saturday Most" : d)));
  await expect(habits.locator(".sm .row .n")).toHaveText(["20m", "0m", "35m", "30m", "45m", "2h 20m", "1h 35m"]);
  await habits.locator(".sm .row .lbl").nth(5).focus();
  await expect(page.locator(".ctip")).toContainText("Saturday: 2h 20m on average");
  await expect(page.locator(".ctip")).toContainText("Played on 10 of 52");

  await habits.getByRole("button", { name: "Table" }).focus();
  await page.keyboard.press("Enter");
  await expect(habits.getByRole("columnheader")).toHaveText(["Weekday", "Average", "Days played"]);
  await expect(habits.getByRole("row", { name: /^Saturday/ }).getByRole("cell")).toHaveText(["Saturday (most)", "2h 20m", "10 of 52"]);
  await expect(habits).toContainText("Average per weekday since 25 December 2025, days without play included.");
});

test("the usual week is a band behind hours per week, and only there", async ({ page }) => {
  await look(page, "classic", { panels: ["habits", "hoursweek", "startedfinished"] });
  await mockHabits(page, () => HABITS);
  await page.goto("./");

  const weekly = weeklyCard(page);
  await expect(weekly.locator(".foot-note")).toHaveText("Usual week: 4h to 9h");
  await expect(weekly.locator("rect.band")).toHaveCount(1);
  expect((await weekly.locator("rect.band").boundingBox())!.height).toBeGreaterThan(10);
  await expect(weekly.locator(".band-edge")).toHaveCount(2);
  await expect(weekly.locator("svg[role=group]")).toHaveAttribute("aria-label", /Usual week: 4h to 9h\.$/);
  // The axis reaches the top of the range even when no week did.
  expect((await weekly.locator("rect.band").boundingBox())!.y).toBeGreaterThanOrEqual((await weekly.locator("svg").boundingBox())!.y);
  // The other bar charts are as they were.
  await expect(card(page, "Started and finished per month")).toBeVisible();
  await expect(page.locator(".home rect.band")).toHaveCount(1);

  await weekly.getByRole("button", { name: "Table" }).click();
  await expect(weekly.locator(".foot-note")).toHaveText("Usual week: 4h to 9h");
  await expect(weekly.locator(".band-sw")).toBeHidden();
});

test("too little history: one sentence, the bars there are, and no band", async ({ page }) => {
  await look(page, "classic");
  let habits: object = { weeks: 3, usual: null, lately: null, weekdaysFrom: fromToday(-25), weekdays: weekdays([0, 0, 30, 0, 0, 60, 0]), favourite: null };
  await mockHabits(page, () => habits);
  await page.goto("./");

  const panel = habitsCard(page);
  await expect(panel.locator(".chart-sub")).toHaveText("After 8 full weeks of play time your usual week shows here. 3 so far.");
  await expect(panel.locator(".sm .row")).toHaveCount(7);
  await expect(panel).not.toContainText("Most");
  await expect(weeklyCard(page).locator("svg")).toBeVisible();
  await expect(weeklyCard(page).locator("rect.band")).toHaveCount(0);
  await expect(weeklyCard(page)).not.toContainText("Usual week");

  habits = { weeks: 0, usual: null, lately: null, weekdaysFrom: null, weekdays: [], favourite: null };
  await page.reload();
  await expect(panel.locator(".chart-empty")).toHaveText("After 8 full weeks of play time your usual week shows here. None so far.");
  await expect(panel.getByRole("button", { name: "Table" })).toHaveCount(0);
});

for (const style of LOOKS)
  for (const width of [390, 1280])
    test(`${style} at ${width}px: both cards fit`, async ({ page }) => {
      await page.setViewportSize({ width, height: width < 700 ? 844 : 900 });
      await look(page, style);
      await mockHabits(page, () => HABITS);
      await page.goto("./");

      const habits = habitsCard(page);
      await expect(habits.locator(".sm .row")).toHaveCount(7);
      await expect(weeklyCard(page).locator("rect.band")).toHaveCount(1);
      await expect(weeklyCard(page)).toContainText("Usual week: 4h to 9h");
      const overflow = () => habits.evaluate((c) => Math.max(...[...c.querySelectorAll(".sm > *, .sm .row > *, .ct td, .ct th, p")].map((e) => e.getBoundingClientRect().right)) - c.getBoundingClientRect().right);
      expect(await overflow()).toBeLessThanOrEqual(0);
      // The longest label is whole, its word included.
      expect(await habits.locator(".sm .row .lbl").nth(5).evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
      await habits.getByRole("button", { name: "Table" }).click();
      expect(await habits.locator(".ct-scroll").evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });

for (const style of LOOKS)
  for (const theme of ["dark", "light"])
    test(`${style} ${theme}: the cards' text reads, also on high contrast`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await look(page, style, { theme });
      await mockHabits(page, () => HABITS);
      await page.goto("./");
      for (const [contrast, min] of [["", 4.5], ["high", 7]] as const) {
        if (contrast) {
          await look(page, style, { theme, contrast });
          await page.reload();
          await expect(page.locator("html")).toHaveAttribute("data-contrast", "more");
        }
        await expect(habitsCard(page).locator(".sm .row")).toHaveCount(7);
        await expect(weeklyCard(page).locator("rect.band")).toHaveCount(1);
        await page.waitForLoadState("networkidle");
        expect.soft(await lowContrast(page, min, ".home .chart-card:has(.habit-bars)"), `habits ${contrast}`).toEqual([]);
        expect.soft(await lowContrast(page, min, ".home .chart-card:has(rect.band)"), `weekly ${contrast}`).toEqual([]);
      }
    });

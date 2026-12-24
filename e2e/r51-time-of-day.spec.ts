/**
 * Round 51: the Time of day part of the Playing habits card, and the range in the calendar. The figures and the hours
 * are answered by the test itself, so they don't depend on what the instance holds; the one game it needs is made here
 * and removed again. Needs AUTH_MODE=none.
 */
import { expect, test, type Page } from "@playwright/test";
import { lowContrast } from "./contrast-helpers.ts";

const H = { "x-gt-client": "e2e" };
const STAMP = Date.now() % 100_000;
const TITLE = `Zz e2e ${STAMP} played in the evening`;
const LOOKS = ["classic", "midnight", "lamplight", "handheld"] as const;
type Look = (typeof LOOKS)[number];
const today = new Date().toLocaleDateString("sv");

let game = 0;

test.beforeAll(async ({ request }) => {
  const res = await request.post("api/games", { headers: H, data: { title: TITLE, status: "backlog", owned: true } });
  expect(res.ok()).toBeTruthy();
  game = ((await res.json()) as { result: { id: number } }).result.id;
  const started = await request.post(`api/games/${game}/start`, { headers: H, data: { target: "Main" } });
  const run = ((await started.json()) as { result: { playthrough: { id: number } } }).result.playthrough.id;
  expect((await request.post(`api/playthroughs/${run}/sessions`, { headers: H, data: { minutes: 90, playedOn: today } })).ok()).toBeTruthy();
});
test.afterAll(async ({ request }) => {
  if (game) await request.delete(`api/games/${game}`, { headers: H });
});

const HOURS = [60, 20, 0, 0, 0, 0, 0, 0, 10, 30, 30, 20, 30, 40, 50, 60, 60, 80, 120, 150, 240, 260, 130, 60];
const FULL = { minutes: 1450, days: 40, hours: HOURS, mostly: { from: 20, to: 23 } };
const thin = (minutes: number) => ({ minutes, days: minutes ? 2 : 0, hours: [], mostly: null });
const SENTENCE = "You mostly play between 20:00 and 23:00.";
const SO_FAR = "Time of day fills in as Steam, a launcher or the timer records your play.";
const COVERS = "From 24h 10m of play with a known time, over the last 12 months. Time you log by hand isn't in it.";

async function mockTime(page: Page, time: () => object) {
  await page.route(
    (u) => u.pathname.endsWith("/api/stats/insights"),
    async (r) => {
      const res = await r.fetch();
      await r.fulfill({ response: res, json: { ...((await res.json()) as object), timeOfDay: time() } });
    },
  );
}

/** A look, with the habits card on. Each test has its own browser, so nothing is left behind. */
async function look(page: Page, style: Look, { theme = "dark", contrast = "" } = {}) {
  await page.addInitScript(
    ([style, theme, contrast]) => {
      localStorage.setItem("gt-style", style!);
      localStorage.setItem("gt-theme", theme!);
      if (contrast) localStorage.setItem("gt-contrast", contrast);
      localStorage.setItem(style === "classic" ? "gt.dashboard.layout" : `gt.dashboard.layout.${style}`, JSON.stringify({ vis: { habits: true } }));
    },
    [style, theme, contrast],
  );
}

const card = (page: Page) => page.locator(".home .chart-card", { has: page.getByRole("heading", { name: "Playing habits", exact: true }) });
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("the server's answer has the part, and time typed by hand isn't in it", async ({ request }) => {
  const read = async () => ((await (await request.get("api/stats/insights")).json()) as { timeOfDay: { minutes: number; hours: number[] } }).timeOfDay;
  const before = await read();
  const detail = (await (await request.get(`api/games/${game}`)).json()) as { playthroughs: { id: number; sessions: object[] }[] };
  expect(detail.playthroughs[0]!.sessions[0]).not.toHaveProperty("hours");
  expect((await request.post(`api/playthroughs/${detail.playthroughs[0]!.id}/sessions`, { headers: H, data: { minutes: 700, playedOn: today } })).ok()).toBeTruthy();
  expect(await read()).toEqual(before);
});

test("too little with a known time: one line, how far it is, and no chart or table", async ({ page }) => {
  await look(page, "classic");
  let time = thin(135);
  await mockTime(page, () => time);
  await page.goto("./");

  const habits = card(page);
  await expect(habits.getByRole("heading", { name: "Time of day" })).toBeVisible();
  await expect(habits.locator(".tod-say")).toHaveText(`${SO_FAR} 2h 15m so far.`);
  await expect(habits.locator(".tod svg")).toHaveCount(0);
  await expect(habits).not.toContainText("You mostly play");
  await habits.getByRole("button", { name: "Table" }).click();
  await expect(habits.locator(".tod .ct")).toHaveCount(0);
  await expect(habits.locator(".tod-say")).toContainText("2h 15m so far.");

  time = thin(0);
  await page.reload();
  await expect(habits.locator(".tod-say")).toHaveText(`${SO_FAR} None so far.`);
});

test("enough of it: the sentence, 24 bars, labels every 6 hours, the keyboard and the table", async ({ page }) => {
  await look(page, "classic");
  await mockTime(page, () => FULL);
  await page.goto("./");

  const habits = card(page);
  await expect(habits.locator(".tod-say")).toHaveText(SENTENCE);
  await expect(habits.locator(".tod .foot-note")).toHaveText(COVERS);
  await expect(habits.locator(".tod rect.hit")).toHaveCount(24);
  await expect(habits.locator(".tod text.ax", { hasText: ":00" })).toHaveText(["00:00", "06:00", "12:00", "18:00"]);
  await expect(habits.locator(".tod svg")).toHaveAttribute("aria-label", `Time played in each hour of the day. ${SENTENCE}`);
  await expect(habits.getByRole("img", { name: "21:00 to 22:00: 4h 20m" })).toHaveCount(1);
  await habits.getByRole("img", { name: "20:00 to 21:00: 4h" }).focus();
  await expect(page.locator(".ctip")).toContainText("20:00 to 21:00");
  await expect(page.locator(".ctip")).toContainText("4h");

  await habits.getByRole("button", { name: "Table" }).focus();
  await page.keyboard.press("Enter");
  const table = habits.locator(".tod table");
  await expect(table.getByRole("columnheader")).toHaveText(["Hour", "Time played"]);
  await expect(table.locator("tbody tr")).toHaveCount(24);
  await expect(table.getByRole("row", { name: /^23:00 to 00:00/ }).getByRole("cell")).toHaveText(["23:00 to 00:00", "1h"]);
  await expect(habits.locator(".tod-say")).toHaveText(SENTENCE);
  await expect(habits.locator(".tod .foot-note")).toHaveText(COVERS);
});

test("on a phone no figure is cut off or written over another, also when hours tie at the end of the day", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await look(page, "classic");
  // The axis reads in hours and minutes, and the two busiest hours are equal, the last one of the day included.
  const hours = HOURS.map((_, h) => (h === 22 ? 100 : h === 23 ? 150 : h >= 18 ? 90 : 0));
  let time = { minutes: 900, days: 12, hours, mostly: { from: 20, to: 0 } };
  await mockTime(page, () => time);
  await page.goto("./");
  const svg = card(page).locator(".tod svg");
  await expect(svg.locator("text.ax", { hasText: "1h 30m" })).toHaveCount(1);
  const edges = () =>
    svg.evaluate((s) => {
      const box = s.getBoundingClientRect();
      const all = [...s.querySelectorAll("text")].map((t) => t.getBoundingClientRect());
      return { left: Math.min(...all.map((r) => r.left)) - box.left, right: box.right - Math.max(...all.map((r) => r.right)) };
    });
  for (const [i, edge] of Object.values(await edges()).entries()) expect(edge, i ? "right" : "left").toBeGreaterThanOrEqual(-0.5);
  time = { ...time, hours: HOURS.map((_, h) => (h === 22 || h === 23 ? 150 : 0)) };
  await page.reload();
  await expect(svg.locator("text.vl")).toHaveText(["2h 30m"]);
});

test("play spread over the whole day gets no sentence", async ({ page }) => {
  await look(page, "classic");
  await mockTime(page, () => ({ minutes: 1440, days: 40, hours: Array(24).fill(60), mostly: null }));
  await page.goto("./");
  const habits = card(page);
  await expect(habits.locator(".tod rect.hit")).toHaveCount(24);
  await expect(habits).not.toContainText("You mostly play");
  await expect(habits.locator(".tod .foot-note")).toContainText("From 24h of play with a known time");
});

test("the calendar's day view and the game's Calendar tab give the range where it is known", async ({ page }) => {
  const hours = { "20": 60, "21": 30 };
  let known = true;
  type Cal = { days: { games: { gameId: number; entries: object[] }[] }[] };
  await page.route(
    (u) => u.pathname.endsWith("/api/calendar"),
    async (r) => {
      const res = await r.fetch();
      const json = (await res.json()) as Cal;
      if (known) for (const d of json.days) for (const g of d.games) if (g.gameId === game) g.entries = g.entries.map((e, i) => (i === 0 ? { ...e, source: "timer", minutes: 90, hours } : e));
      await r.fulfill({ response: res, json });
    },
  );
  await page.route(
    (u) => u.pathname.endsWith(`/api/games/${game}`),
    async (r) => {
      if (r.request().method() !== "GET") return r.continue();
      const res = await r.fetch();
      const json = (await res.json()) as { playthroughs: { sessions: object[] }[] };
      for (const p of json.playthroughs) p.sessions = p.sessions.map((s, i) => (i === 0 ? { ...s, source: "timer", minutes: 90, hours } : s));
      await r.fulfill({ response: res, json });
    },
  );

  await page.goto(`calendar?view=day&date=${today}`);
  const row = page.locator(".cal-game", { hasText: TITLE });
  await expect(row.locator(".cal-game-src")).toContainText("Time of day: 20:00 to 22:00");
  await row.getByRole("button", { name: "Open details" }).click();
  const drawer = page.getByRole("dialog");
  await drawer.getByRole("tab", { name: "Calendar" }).click();
  await expect(drawer.locator(".gc")).toContainText("20:00 to 22:00");

  known = false;
  await page.goto(`calendar?view=day&date=${today}`);
  await expect(row).toContainText("Logged");
  await expect(row).not.toContainText("Time of day");
});

for (const style of LOOKS)
  for (const width of [390, 1280])
    test(`${style} at ${width}px: the part fits`, async ({ page }) => {
      await page.setViewportSize({ width, height: width < 700 ? 844 : 900 });
      await look(page, style);
      await mockTime(page, () => FULL);
      await page.goto("./");

      const habits = card(page);
      await expect(habits.locator(".tod rect.hit")).toHaveCount(24);
      const outside = () => habits.evaluate((c) => Math.max(...[...c.querySelectorAll(".tod > *, .tod svg text, .tod .ct td, .tod .ct th")].map((e) => e.getBoundingClientRect().right)) - c.getBoundingClientRect().right);
      expect(await outside()).toBeLessThanOrEqual(0);
      // No axis label runs off the left of its chart, or into the next one.
      const clash = await habits.locator(".tod svg").evaluate((svg) => {
        const boxes = [...svg.querySelectorAll("text")].map((t) => t.getBoundingClientRect());
        const hit = boxes.some((a, i) => boxes.some((b, j) => i < j && a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5));
        return { left: Math.min(...boxes.map((b) => b.left)) - svg.getBoundingClientRect().left, hit };
      });
      expect(clash.left).toBeGreaterThanOrEqual(-0.5);
      expect(clash.hit).toBe(false);
      await habits.getByRole("button", { name: "Table" }).click();
      await expect(habits.locator(".tod tbody tr")).toHaveCount(24);
      expect(await outside()).toBeLessThanOrEqual(0);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });

for (const style of LOOKS)
  for (const theme of ["dark", "light"])
    test(`${style} ${theme}: the part's text reads, also on high contrast`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await look(page, style, { theme });
      await mockTime(page, () => FULL);
      await page.goto("./");
      for (const [contrast, min] of [["", 4.5], ["high", 7]] as const) {
        if (contrast) {
          await look(page, style, { theme, contrast });
          await page.reload();
          await expect(page.locator("html")).toHaveAttribute("data-contrast", "more");
        }
        await expect(card(page).locator(".tod rect.hit")).toHaveCount(24);
        await page.waitForLoadState("networkidle");
        expect.soft(await lowContrast(page, min, ".home .chart-card:has(.tod)"), `time of day ${contrast}`).toEqual([]);
      }
    });

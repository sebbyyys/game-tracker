/**
 * The dashboard's three insights: the week in one sentence, Looking back and Backlog age. The games it needs are made
 * here and removed again; the empty, import-day and sentence cases are answered by the test, so they don't depend on
 * what the instance holds. Needs AUTH_MODE=none.
 */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const H = { "x-gt-client": "e2e" };
const STAMP = Date.now() % 100_000;
const LOOKS = ["classic", "midnight", "lamplight", "handheld"] as const;
type Look = (typeof LOOKS)[number];

const day = (d: Date) => d.toLocaleDateString("sv");
const now = new Date();
/** Days from today, as a local YYYY-MM-DD. */
const fromToday = (n: number) => day(new Date(now.getFullYear(), now.getMonth(), now.getDate() + n, 12));
const sinceMonday = (now.getDay() + 6) % 7;
/** The same day ten years back (28 February for a leap day), old enough to come first in Looking back. */
const tenYearsAgo = day(new Date(now.getFullYear() - 10, now.getMonth(), now.getMonth() === 1 && now.getDate() === 29 ? 28 : now.getDate(), 12));

const made: number[] = [];
let finished = 0;
let aged = 0;
const FINISHED = `Zz e2e ${STAMP} finished long ago`;
const AGED = `Zz e2e ${STAMP} waiting a very long time`;
const LONG = `Zz e2e ${STAMP} The Extraordinarily Long Chronicle of a Game with a Very Long Name Indeed`;

async function create(request: APIRequestContext, data: Record<string, unknown>) {
  const res = await request.post("api/games", { headers: H, data });
  expect(res.ok()).toBeTruthy();
  const id = ((await res.json()) as { result: { id: number } }).result.id;
  made.push(id);
  return id;
}

test.beforeAll(async ({ request }) => {
  finished = await create(request, { title: FINISHED, status: "backlog", owned: true });
  expect((await request.post(`api/games/${finished}/complete`, { headers: H, data: { completedOn: tenYearsAgo, score: 8 } })).ok()).toBeTruthy();
  // Added twelve years ago but created today: a real date, so it counts.
  aged = await create(request, { title: AGED, status: "backlog", owned: true, addedOn: `${now.getFullYear() - 12}-01-05` });
});
test.afterAll(async ({ request }) => {
  for (const id of made.splice(0)) await request.delete(`api/games/${id}`, { headers: H });
});

const look = (page: Page, style: Look) =>
  page.addInitScript((s) => {
    localStorage.setItem("gt-style", s);
    localStorage.setItem("gt-theme", "dark");
  }, style);

const heading = (page: Page, name: string) => page.locator(".home h2", { hasText: new RegExp(`^${name}$`) });
const backCard = (page: Page) => page.locator(".home section.lookback");
const ageCard = (page: Page) => page.locator(".home .chart-card", { has: page.getByRole("heading", { name: "Backlog age" }) });
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const BUCKETS = ["Under 3 months", "3–6 months", "6–12 months", "1–2 years", "2–5 years", "Over 5 years"];
type Age = Record<string, unknown>;
const age = (o: Age): Age => ({ total: 0, known: 0, unknownImport: 0, unknownNoDate: 0, median: null, buckets: BUCKETS.map((label) => ({ label, count: 0 })), oldest: [], ...o });

async function mockInsights(page: Page, body: () => { lookBack: unknown[]; backlogAge: Age }) {
  await page.route((u) => u.pathname.endsWith("/api/stats/insights"), (r) => r.fulfill({ json: body() }));
}

interface Week {
  sessions: { gameId: number; title: string; playedOn: string; minutes: number }[];
  finishes: { gameId: number; title: string; completedOn: string }[];
}

/** Answers the two requests the week sentence is made from. */
async function mockWeek(page: Page, week: () => Week) {
  await page.route(
    (u) => u.pathname.endsWith("/api/sessions"),
    (r) => r.fulfill({ json: week().sessions.map((s, i) => ({ id: i + 1, note: null, source: "manual", playthroughId: 1, ...s })) }),
  );
  await page.route(
    (u) => u.pathname.endsWith("/api/stats"),
    async (r) => {
      const res = await r.fetch();
      const stats = (await res.json()) as Record<string, unknown>;
      const recentCompletions = week().finishes.map((f, i) => ({ completionId: i + 1, score: null, playedMin: null, platform: null, hundredPercent: null, recommend: null, artVersion: null, ...f }));
      await r.fulfill({ response: res, json: { ...stats, recentCompletions } });
    },
  );
}

const session = (gameId: number, title: string, daysFromMonday: number, minutes: number) => ({ gameId, title, playedOn: fromToday(daysFromMonday - sinceMonday), minutes });

test("Looking back and Backlog age read the instance's games and open them", async ({ page }) => {
  await look(page, "classic");
  await page.goto("./");

  const row = backCard(page).getByRole("button", { name: new RegExp(FINISHED) });
  await expect(row).toContainText("10 years ago");
  await expect(row).toContainText(`You finished ${FINISHED}`);
  await expect(row).toContainText("Score 8/10");
  await expect(row).toContainText(String(now.getFullYear() - 10));
  expect(await backCard(page).locator(".lb-row").count()).toBeLessThanOrEqual(3);
  // Near the top: before the cards, Backlog age's among them.
  await expect(ageCard(page)).toBeVisible();
  const titles = await page.locator(".home .pn .ph h2").allTextContents();
  expect(titles.indexOf("Looking back")).toBeLessThan(titles.indexOf("Backlog breakdown"));
  expect(titles.indexOf("Backlog age")).toBeGreaterThan(titles.indexOf("Backlog breakdown"));
  await row.click();
  await expect(page).toHaveURL(new RegExp(`game=${finished}\\b`));
  await page.keyboard.press("Escape");

  const card = ageCard(page);
  await expect(card).toContainText("Waiting longest");
  await expect(card.locator(".age-list li")).not.toHaveCount(0);
  await card.getByRole("button", { name: "Table" }).click();
  await expect(card.getByRole("columnheader", { name: "Waited" })).toBeVisible();
  await expect(card.getByRole("cell", { name: "Over 5 years" })).toBeVisible();
  await card.getByRole("button", { name: AGED }).click();
  await expect(page).toHaveURL(new RegExp(`game=${aged}\\b`));
});

test("empty cards, the import-day note and its link", async ({ page }) => {
  await look(page, "classic");
  let backlogAge = age({ total: 111, unknownImport: 111 });
  await mockInsights(page, () => ({ lookBack: [], backlogAge }));
  await page.goto("./");

  const card = ageCard(page);
  await expect(card).toContainText("111 games only have the day you imported them.");
  await expect(card.locator(".age-list")).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Table" })).toHaveCount(0);
  // Nothing to look back on: no card at all, and no empty cell for it.
  await expect(heading(page, "Looking back")).toHaveCount(0);
  await page.getByRole("button", { name: "Edit dashboard" }).click();
  await expect(backCard(page)).toContainText("Nothing was finished, started or played around this day in the past");
  await page.getByRole("button", { name: "Done" }).click();

  backlogAge = age({});
  await page.reload();
  await expect(card).toContainText("Nothing is waiting in your backlog.");

  // Fewer than four known games: just the list.
  backlogAge = age({
    total: 3,
    known: 2,
    unknownImport: 1,
    oldest: [
      { gameId: aged, title: AGED, since: "2014-01-05", days: 4000, months: 131 },
      { gameId: finished, title: FINISHED, since: fromToday(-12), days: 12, months: 0 },
    ],
  });
  await page.reload();
  await expect(card.locator(".age-list li")).toHaveCount(2);
  await expect(card.locator(".age-list")).toContainText("10y 11m");
  await expect(card.locator(".age-list")).toContainText("12 days");
  await expect(card).not.toContainText("Half of your backlog");
  await expect(card.locator(".age-bars")).toHaveCount(0);
  await expect(card).toContainText("1 game only has the day you imported it.");
  backlogAge = { ...backlogAge, total: 6, unknownImport: 3, unknownNoDate: 1 };
  await page.reload();
  await expect(card).toContainText("3 games only have the day you imported them, and 1 has no added date.");

  await card.getByRole("link", { name: "Get the real dates from Steam" }).click();
  await expect(page).toHaveURL(/\/settings.*#steam$/);
  await expect(page.getByText("Purchase dates from Steam", { exact: true }).first()).toBeInViewport();
});

test("the week in one sentence, and its names open the game", async ({ page }) => {
  await look(page, "classic");
  const days = Math.min(3, sinceMonday + 1);
  let week: Week = {
    // 60 minutes a day for the finished game, and one long evening of the other.
    sessions: [...Array.from({ length: days }, (_, i) => session(finished, FINISHED, i, 60)), session(aged, AGED, 0, 200)],
    finishes: [{ gameId: finished, title: FINISHED, completedOn: fromToday(0) }],
  };
  await mockWeek(page, () => week);
  await page.goto("./");

  const line = page.locator(".week-line");
  const total = days * 60 + 200;
  const time = `${Math.floor(total / 60)}h ${String(total % 60).padStart(2, "0")}m`;
  await expect(line).toHaveText(`You've played ${time}${days > 1 ? ` over ${days} days` : ""} this week, mostly ${AGED}, and finished ${FINISHED}.`);
  await line.getByRole("button", { name: AGED }).click();
  await expect(page).toHaveURL(new RegExp(`game=${aged}\\b`));
  await page.keyboard.press("Escape");

  week = { sessions: [session(aged, AGED, -5, 370)], finishes: [] };
  await page.reload();
  await expect(line).toHaveText(`Nothing logged yet this week. Last week you played 6h 10m, all of it ${AGED}.`);

  week = { sessions: [], finishes: [{ gameId: finished, title: FINISHED, completedOn: fromToday(0) }] };
  await page.reload();
  await expect(line).toHaveText(`You finished ${FINISHED} this week.`);

  week = { sessions: [], finishes: [] };
  await page.reload();
  await expect(backCard(page)).toBeVisible();
  await expect(line).toHaveCount(0);
});

test("Backlog age starts hidden in Midnight and can be added", async ({ page }) => {
  await look(page, "midnight");
  await page.goto("./");
  await expect(backCard(page)).toBeVisible();
  await expect(heading(page, "Backlog age")).toHaveCount(0);
  await page.getByRole("button", { name: "Edit dashboard" }).click();
  await page.getByRole("button", { name: "Add chart" }).click();
  await page.getByRole("menuitem", { name: "Backlog age" }).click();
  await expect(ageCard(page)).toContainText("Waiting");
});

for (const style of LOOKS)
  for (const width of [390, 1280, 1920])
    test(`${style} at ${width}px: the sentence and cards fit`, async ({ page }) => {
      await page.setViewportSize({ width, height: width < 700 ? 844 : 900 });
      await look(page, style);
      await mockWeek(page, () => ({ sessions: [session(aged, LONG, 0, 90), session(finished, FINISHED, 0, 30)], finishes: [{ gameId: finished, title: FINISHED, completedOn: fromToday(0) }] }));
      await page.goto("./");

      const line = page.locator(".week-line");
      await expect(line).toContainText("mostly");
      await expect(backCard(page).locator(".lb-row").first()).toBeVisible();
      await expect(heading(page, "Backlog age")).toHaveCount(style === "classic" ? 1 : 0);
      if (style === "classic") await expect(ageCard(page)).toContainText("Waiting");
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      // The names stay inside the sentence's own width.
      const box = (await line.boundingBox())!;
      for (const name of await line.getByRole("button").all()) {
        const b = (await name.boundingBox())!;
        expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width + 1);
        if (width < 700) expect(b.height).toBeGreaterThanOrEqual(44);
      }
      // A row of its own: above the buttons on a phone, under them on a wider screen.
      const actions = (await page.getByRole("button", { name: "Edit dashboard" }).boundingBox())!;
      if (width < 700) expect(box.y + box.height).toBeLessThanOrEqual(actions.y + 1);
      else expect(box.y).toBeGreaterThanOrEqual(actions.y + actions.height - 1);
    });

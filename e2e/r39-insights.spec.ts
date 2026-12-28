/**
 * The dashboard's insights: the week in one sentence, Looking back, Backlog age and Genres. The games it needs are made
 * here and removed again; the empty, import-day, sentence and genre cases are answered by the test, so they don't depend
 * on what the instance holds. Needs AUTH_MODE=none.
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
const GENRE = `Zz e2e genre ${STAMP}`;

async function create(request: APIRequestContext, data: Record<string, unknown>) {
  const res = await request.post("api/games", { headers: H, data });
  expect(res.ok()).toBeTruthy();
  const id = ((await res.json()) as { result: { id: number } }).result.id;
  made.push(id);
  return id;
}

test.beforeAll(async ({ request }) => {
  finished = await create(request, { title: FINISHED, status: "backlog", owned: true, genre: GENRE });
  expect((await request.post(`api/games/${finished}/complete`, { headers: H, data: { completedOn: tenYearsAgo, score: 8 } })).ok()).toBeTruthy();
  // Added twelve years ago but created today: a real date, so it counts.
  aged = await create(request, { title: AGED, status: "backlog", owned: true, addedOn: `${now.getFullYear() - 12}-01-05` });
});
test.afterAll(async ({ request }) => {
  for (const id of made.splice(0)) await request.delete(`api/games/${id}`, { headers: H });
});

/** A dashboard saved before round 65 keeps Looking back, and in Classic Backlog age and Genres as cards of their own. */
const look = (page: Page, style: Look) =>
  page.addInitScript((s) => {
    localStorage.setItem("gt-style", s);
    localStorage.setItem("gt-theme", "dark");
    const key = s === "classic" ? "gt.dashboard.layout" : `gt.dashboard.layout.${s}`;
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ order: [], vis: {}, size: {} }));
  }, style);

const heading = (page: Page, name: string) => page.locator(".home h2", { hasText: new RegExp(`^${name}$`) });
const backCard = (page: Page) => page.locator(".home section.lookback");
const ageCard = (page: Page) => page.locator(".home .chart-card", { has: page.getByRole("heading", { name: "Backlog age" }) });
const genreCard = (page: Page) => page.locator(".home .chart-card", { has: page.getByRole("heading", { name: "Genres", exact: true }) });
/** Esc works once the game's panel is open and has loaded; the address changes a moment before that. */
async function closeDrawer(page: Page) {
  const panel = page.locator(".dw-root:not(.dw-ghost)").getByRole("dialog");
  await expect(panel.getByRole("tablist", { name: "Game details" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
}
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const BUCKETS = ["Under 3 months", "3–6 months", "6–12 months", "1–2 years", "2–5 years", "Over 5 years"];
type Age = Record<string, unknown>;
const age = (o: Age): Age => ({ total: 0, known: 0, unknownImport: 0, unknownNoDate: 0, median: null, buckets: BUCKETS.map((label) => ({ label, count: 0 })), oldest: [], ...o });

const genre = (name: string, owned: number, started: number, finished: number) => ({ name, owned, started, finished });
const NO_GENRES = { rows: [] as ReturnType<typeof genre>[], known: 0, unknown: 0 };
/** Ten genres, among them the awkward names; the card draws the first eight. */
const GENRES = {
  rows: [
    genre("Action", 120, 90, 30),
    genre("Adventure", 14, 9, 6),
    genre("Massively Multiplayer", 12, 2, 1),
    genre("RPG", 9, 4, 3),
    genre("Strategy", 8, 2, 2),
    genre("Puzzle", 7, 3, 3),
    genre("Role-playing (RPG)", 6, 4, 2),
    genre("Simulation", 5, 2, 2),
    genre("Racing", 2, 1, 0),
    genre("Sports", 1, 0, 0),
  ],
  known: 40,
  unknown: 3,
};

const insightsUrl = (u: URL) => u.pathname.endsWith("/api/stats/insights");

async function mockInsights(page: Page, body: () => { lookBack: unknown[]; backlogAge: Age; genres?: typeof NO_GENRES }) {
  await page.route(insightsUrl, (r) => r.fulfill({ json: { genres: NO_GENRES, releaseAge: { year: new Date().getFullYear(), total: 0, groups: [] }, ...body() } }));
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
  await closeDrawer(page);

  const card = ageCard(page);
  await expect(card).toContainText("Waiting longest");
  await expect(card.locator(".age-list li")).not.toHaveCount(0);
  await card.getByRole("button", { name: "Table" }).click();
  await expect(card.getByRole("columnheader", { name: "Waited" })).toBeVisible();
  await expect(card.getByRole("cell", { name: "Over 5 years" })).toBeVisible();
  await card.getByRole("button", { name: AGED }).click();
  await expect(page).toHaveURL(new RegExp(`game=${aged}\\b`));
  await closeDrawer(page);

  // The finished game's genre came through the real request: one owned, started and finished.
  const genres = genreCard(page);
  await genres.getByRole("button", { name: "Table" }).click();
  await expect(genres.getByRole("row", { name: new RegExp(GENRE) }).getByRole("cell")).toHaveText([GENRE, "1", "1", "1", "100%"]);
});

test("Genres: the sentence, the bars, the table and the empty cases", async ({ page }) => {
  await look(page, "classic");
  let genres = GENRES;
  await mockInsights(page, () => ({ lookBack: [], backlogAge: age({}), genres }));
  await page.goto("./");

  const card = genreCard(page);
  await expect(card).toContainText("You finish Adventure games most often: 6 of 14. Massively Multiplayer games wait the most: 1 of 12 finished.");
  await expect(card.getByRole("list", { name: "Series" }).getByRole("listitem")).toHaveText(["Owned", "Started", "Finished"]);
  await expect(card.locator(".sm .row")).toHaveCount(8);
  await expect(card.locator(".sm .row").first().locator(".n")).toHaveText(["120", "90", "30"]);
  // Owned, started and finished lie over one another from the same edge, each no longer than the one under it.
  const bars = await card.locator(".sm .row").first().locator(".trk i").evaluateAll((list) => list.map((i) => ({ left: (i as HTMLElement).offsetLeft, width: (i as HTMLElement).offsetWidth })));
  expect(bars).toHaveLength(3);
  expect(new Set(bars.map((b) => b.left)).size).toBe(1);
  expect(bars.map((b) => b.width)).toEqual([...bars.map((b) => b.width)].sort((a, b) => b - a));
  await expect(card).toContainText("A game counts under each of its genres. 3 games have no genre yet.");

  await card.getByRole("button", { name: "Table" }).click();
  await expect(card.getByRole("columnheader", { name: "Share finished" })).toBeVisible();
  await expect(card.locator("tbody tr")).toHaveCount(10);
  await expect(card.getByRole("row", { name: /^Racing/ }).getByRole("cell")).toHaveText(["Racing", "2", "1", "0", "0%"]);
  await card.getByRole("button", { name: "Chart" }).click();

  genres = NO_GENRES;
  await page.reload();
  await expect(card).toContainText("Your library is empty, so there are no genres to show yet.");
  await expect(card.getByRole("button", { name: "Table" })).toHaveCount(0);
  genres = { rows: [], known: 0, unknown: 5 };
  await page.reload();
  await expect(card).toContainText("None of your games has a genre yet.");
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
  await expect(card).toContainText("3 games only have the day you imported them, and 1 has no \"Got it on\" date.");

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
  await closeDrawer(page);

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

test("Backlog age and Genres start hidden in Midnight and can be added", async ({ page }) => {
  await look(page, "midnight");
  await page.goto("./");
  await expect(backCard(page)).toBeVisible();
  await expect(heading(page, "Backlog age")).toHaveCount(0);
  await page.getByRole("button", { name: "Edit dashboard" }).click();
  await page.getByRole("button", { name: "Add chart" }).click();
  await page.getByRole("menuitem", { name: "Backlog age" }).click();
  await expect(ageCard(page)).toContainText("Waiting");
  await expect(heading(page, "Genres")).toHaveCount(0);
  await page.getByRole("button", { name: "Add chart" }).click();
  await page.getByRole("menuitem", { name: "Genres" }).click();
  await expect(genreCard(page)).toContainText("A game counts under each of its genres.");
});

for (const style of LOOKS)
  for (const width of [390, 1280, 1920])
    test(`${style} at ${width}px: the sentence and cards fit`, async ({ page }) => {
      await page.setViewportSize({ width, height: width < 700 ? 844 : 900 });
      await look(page, style);
      // Classic's older dashboard has Genres already; the other looks have it switched on here.
      if (style !== "classic") await page.addInitScript((s) => localStorage.setItem(`gt.dashboard.layout.${s}`, JSON.stringify({ vis: { genres: true } })), style);
      await page.route(insightsUrl, async (r) => {
        const res = await r.fetch();
        await r.fulfill({ response: res, json: { ...((await res.json()) as object), genres: GENRES } });
      });
      await mockWeek(page, () => ({ sessions: [session(aged, LONG, 0, 90), session(finished, FINISHED, 0, 30)], finishes: [{ gameId: finished, title: FINISHED, completedOn: fromToday(0) }] }));
      await page.goto("./");

      // Classic says the week in a line of its own; the other looks say it themselves (round 66).
      const line = page.locator(".week-line");
      const said = style === "classic" ? line : page.locator({ midnight: ".mh .dh-week", lamplight: ".ll-verdict", handheld: ".hh-sentence:not(.hh-sentence-wait)" }[style]);
      if (style === "classic") await expect(line).toContainText("mostly");
      else {
        await expect(said).toBeVisible();
        await expect(line).toHaveCount(0);
      }
      await expect(backCard(page).locator(".lb-row").first()).toBeVisible();
      await expect(heading(page, "Backlog age")).toHaveCount(style === "classic" ? 1 : 0);
      if (style === "classic") await expect(ageCard(page)).toContainText("Waiting");
      const genres = genreCard(page);
      await expect(genres.locator(".sm .row")).toHaveCount(8);
      // Every name and count stays inside the card, and the table has no column cut off.
      expect(await genres.evaluate((c) => Math.max(...[...c.querySelectorAll(".sm > *, .sm .row > *")].map((e) => e.getBoundingClientRect().right)) - c.getBoundingClientRect().right)).toBeLessThanOrEqual(0);
      await genres.getByRole("button", { name: "Table" }).click();
      expect(await genres.locator(".ct-scroll").evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
      await genres.getByRole("button", { name: "Chart" }).click();
      if (style === "classic") {
        // No hole among the cards: empty cells come only after the last one.
        const holes = await genres.locator("xpath=ancestor::div[contains(@class,'grid3')][1]").evaluate((g) => {
          const empty = [...g.children].map((k) => k.getAttribute("aria-hidden") === "true");
          return empty.slice(0, empty.lastIndexOf(false)).filter(Boolean).length;
        });
        expect(holes).toBe(0);
      }
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      // The names stay inside the sentence's own width.
      const box = (await said.boundingBox())!;
      for (const name of await said.getByRole("button").all()) {
        const b = (await name.boundingBox())!;
        expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width + 1);
        if (width < 700 && style === "classic") expect(b.height).toBeGreaterThanOrEqual(44);
      }
      if (style !== "classic") return;
      // A row of its own: above the buttons on a phone, under them on a wider screen.
      // Both are measured at the same moment: the page may still be scrolling.
      const edit = await page.getByRole("button", { name: width < 700 ? "More dashboard actions" : "Edit dashboard" }).elementHandle();
      const gap = await line.evaluate((l, [e, phone]) => {
        const [a, b] = [l.getBoundingClientRect(), (e as Element).getBoundingClientRect()];
        return phone ? b.top - a.bottom : a.top - b.bottom;
      }, [edit, width < 700] as const);
      expect(gap).toBeGreaterThanOrEqual(-1);
    });

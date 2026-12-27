/** Backlog forecast card (clear date, what-if, what fits this month) and the weekly hours goal on the calendar. Deletes its games and restores the settings. */
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });
const H = { "x-gt-client": "e2e" };
const iso = (d: Date) => d.toLocaleDateString("sv");
const daysAgo = (n: number) => iso(new Date(Date.now() - n * 86_400_000));

async function addGame(page: Page, data: Record<string, unknown>) {
  const res = await page.request.post("api/games", { headers: H, data });
  expect(res.ok()).toBe(true);
  return (await res.json()).result.id as number;
}

/** Starts a run for the game and logs the given minutes on the given days. */
async function logPlay(page: Page, gameId: number, days: [string, number][]) {
  expect((await page.request.post(`api/games/${gameId}/start`, { headers: H, data: { target: "Main" } })).ok()).toBe(true);
  const pt = (await (await page.request.get(`api/games/${gameId}`)).json()).playthroughs[0].id as number;
  for (const [playedOn, duration] of days) expect((await page.request.post(`api/playthroughs/${pt}/sessions`, { headers: H, data: { playedOn, duration } })).ok()).toBe(true);
}

/** Serves the real stats with a pace of our choosing and nothing left on the games being played. */
async function fakePace(page: Page, minPerWeek: number) {
  await page.unroute("**/api/stats");
  await page.route("**/api/stats", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.pace = { minPerWeek, source: "recent", weeks: 8 };
    body.tiles.nowPlaying.hoursLeftMin = 0;
    await route.fulfill({ response, json: body });
  });
}

test("the server works out the pace from logged play", async ({ page }) => {
  const id = await addGame(page, { title: `E2E pace ${Date.now()}` });
  try {
    await logPlay(page, id, [[daysAgo(17), 60], [daysAgo(10), 60]]);
    const { pace } = await (await page.request.get("api/stats")).json();
    expect(pace.source).toBe("recent");
    expect(pace.weeks).toBeGreaterThanOrEqual(2);
    expect(pace.minPerWeek).toBeGreaterThan(0);
  } finally {
    await page.request.delete(`api/games/${id}`, { headers: H });
  }
});

test("the forecast card: date, what-if, what fits, collapse, and the same figure on the dashboard", async ({ page }) => {
  const id = await addGame(page, { title: `E2E no length ${Date.now()}` });
  try {
    await fakePace(page, 60);
    await page.goto("backlog");
    const card = page.getByRole("region", { name: "Backlog forecast" });
    const big = card.locator(".fc-big");
    const line = page.locator(".bx-fc");
    const toggle = card.getByRole("button", { name: "Forecast" });

    // Closed by default: one line with the answer, under the title.
    await expect(line).toHaveAttribute("aria-expanded", "false");
    await expect(line).toHaveText(/^At your pace, clear in about \d+ years\.$/);
    await expect(card).toHaveCount(0);
    await line.click();
    await expect(big).toHaveText(/^About \d+ years$/);
    const atOneHour = (await big.textContent())!;
    await expect(card.locator(".fc-text").first()).toContainText("At 1h a week, your average over the last 8 full weeks.");
    await expect(card).toContainText(/\d+ games? (has|have) no length and (isn't|aren't) counted\./);

    // What-if: changes the date at once and Reset goes back.
    const stepper = card.getByRole("group", { name: "Try another pace" });
    await stepper.getByRole("button", { name: "More hours a week" }).click();
    await expect(stepper.getByRole("status")).toHaveText("2h");
    await expect(big).not.toHaveText(atOneHour);
    await stepper.getByRole("button", { name: "Reset" }).click();
    await expect(big).toHaveText(atOneHour);
    await stepper.getByRole("button", { name: "Fewer hours a week" }).click();
    await expect(big).toHaveText("No date yet");
    await expect(card).toContainText("Log some play, or try a number of hours below, to get a date.");

    // The dashboard says the same, in the Backlog panel (hidden until added).
    await page.evaluate(() => localStorage.setItem("gt.dashboard.layout", JSON.stringify({ v: 2, order: [], vis: { backlog: true }, size: {} })));
    await page.goto("./");
    const row = page.locator(".stat-row", { hasText: "Time to clear" });
    await expect(row.locator("dd")).toHaveText(atOneHour);
    await expect(row).toContainText("at 1h a week, your last 8 weeks");

    // Plenty of time: four games fit, the first being the first of Up next.
    await fakePace(page, 168 * 60);
    await page.goto("backlog");
    const fits = card.getByRole("list", { name: "Games that fit this month" });
    await expect(fits.getByRole("listitem")).toHaveCount(4);
    const first = page.locator("tbody tr[data-id]").first().locator(".t");
    await expect(fits.locator(".upn-t").first()).toHaveText((await first.textContent())!);
    await expect(big).toHaveText(/^[A-Z][a-z]+ \d{4}$/);
    await fits.getByRole("button", { name: /^Start playing / }).first().click();
    const dialog = page.getByRole("dialog", { name: "Start playing" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();

    // Your choice wins after a reload, open or closed.
    await page.reload();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(fits).toBeVisible();
    await toggle.click();
    await expect(card).toHaveCount(0);
    await expect(line).toHaveAttribute("aria-expanded", "false");
    await expect(line).toHaveText(/^At your pace, clear by [A-Z][a-z]+ \d{4}\.$/);
    await page.reload();
    await expect(line).toHaveAttribute("aria-expanded", "false");
    await expect(fits).toHaveCount(0);
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await page.request.delete(`api/games/${id}`, { headers: H });
  }
});

test("the calendar marks weeks that reached the weekly goal", async ({ page }) => {
  const before = await (await page.request.get("api/settings")).json();
  const goal = (weekHours: number | null) => page.request.put("api/settings", { headers: H, data: { goals: { weekHours } } });
  const id = await addGame(page, { title: `E2E week goal ${Date.now()}` });
  try {
    // 28 February to 6 March 2011 crosses two months; the week after it falls short.
    await logPlay(page, id, [["2011-02-28", 40], ["2011-03-01", 40], ["2011-03-08", 30], [daysAgo(0), 30]]);
    expect((await goal(1)).ok()).toBe(true);
    const reached = page.getByRole("button", { name: "Week of 28 Feb: 1h 20m. Reached the weekly goal of 1h. Show the week." });
    for (const month of ["2011-02-15", "2011-03-15"]) {
      await page.goto(`calendar?view=month&date=${month}`);
      await expect(reached).toBeVisible();
      await expect(reached.locator("svg")).toBeVisible();
    }
    // A past week that missed it looks and reads as it always did.
    const missed = page.getByRole("button", { name: "Week of 7 Mar: 0h 30m. Show the week." });
    await expect(missed).toBeVisible();
    await expect(missed.locator("svg")).toHaveCount(0);
    await expect(page.locator(".cal-goal")).toContainText("Week reached your 1h goal. Past weeks are checked against today's goal.");

    // A phone has no week column, so the line under the grid says it in words.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.locator(".cal-goal-phone")).toContainText("Weekly goal 1h. Reached in the week of 28 Feb.");
    await expect(reached).toBeHidden();
    await page.setViewportSize({ width: 1440, height: 900 });

    // This week shows how far along it is.
    expect((await goal(100)).ok()).toBe(true);
    await page.goto(`calendar?view=month&date=${daysAgo(0)}`);
    const current = page.getByRole("button", { name: /^Week of .* of the 100h weekly goal so far\. Show the week\.$/ });
    await expect(current).toContainText("of 100h");

    // No goal, nothing extra.
    expect((await goal(null)).ok()).toBe(true);
    await page.goto("calendar?view=month&date=2011-03-15");
    await expect(page.getByRole("button", { name: "Week of 28 Feb: 1h 20m. Show the week." })).toBeVisible();
    await expect(page.locator(".cal-goal")).toHaveCount(0);
  } finally {
    await goal(before.goals?.weekHours ?? null);
    await page.request.delete(`api/games/${id}`, { headers: H });
  }
});

test("no page scrolls sideways on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // Not out yet, with a title far wider than the screen, so the dashboard lists it under "Coming soon".
  const title = `E2E width ${Date.now()}: the complete anniversary edition with every expansion`;
  const id = await addGame(page, { title, releaseYear: new Date().getFullYear() + 1 });
  const fits = async () => {
    await page.waitForLoadState("networkidle");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(await page.evaluate(() => window.innerWidth));
  };
  try {
    await page.goto("./");
    // Classic shows the soonest as one line; the others wait behind "Show all".
    const soon = page.getByRole("region", { name: "Coming soon" });
    await expect(soon.getByRole("listitem").first()).toBeVisible();
    const all = soon.getByRole("button", { name: /^Show all/ });
    if (await all.count()) await all.click();
    await expect(soon.getByRole("button", { name: title })).toBeVisible();
    await fits();

    await page.goto("backlog");
    const toggle = page.locator(".bx-fc");
    await expect(toggle).toBeVisible();
    await fits();
    await toggle.click();
    await expect(page.getByRole("heading", { name: "What fits this month" })).toBeVisible();
    await fits();

    await page.goto("calendar?view=month");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await fits();
  } finally {
    await page.request.delete(`api/games/${id}`, { headers: H });
  }
});

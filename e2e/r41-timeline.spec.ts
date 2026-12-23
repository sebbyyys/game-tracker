/**
 * Round 41: the timeline in Play history (switch, filters, "Show more", prices) and the latest Steam news on Overview.
 * Makes its own games and deletes them. News and price history are answered here, so nothing leaves the machine.
 */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

test.use({ viewport: { width: 1280, height: 900 } });
const H = { "x-gt-client": "e2e" };
const STAMP = Date.now();
const LOOKS = ["classic", "midnight", "lamplight", "handheld"] as const;
const STEAM_APP = 800_000_000 + (STAMP % 90_000_000);

const made: number[] = [];
/** A Steam game being played: 24 days of play, a note, five achievements on one day and one with no date. */
let full = 0;
/** Completed with no tracked run. */
let done = 0;
/** On the wishlist. */
let wish = 0;
/** Just added, with no dates at all (as the app's Add game leaves it). */
let fresh = 0;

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

test.beforeAll(async ({ request }) => {
  full = await game(request, { title: `Zz e2e timeline ${STAMP}`, steamAppId: STEAM_APP, addedOn: "2026-01-10" });
  const pt = (await post(request, `api/games/${full}/start`, { target: "Main", startedOn: "2026-02-01", mode: "new" })).result.playthrough.id as number;
  for (let day = 1; day <= 24; day++) await post(request, `api/playthroughs/${pt}/sessions`, { playedOn: `2026-02-${String(day).padStart(2, "0")}`, duration: "1h 5m" });
  await post(request, `api/playthroughs/${pt}/notes`, { notedOn: "2026-03-03", text: `Zz a long note that has to wrap. ${"It goes on and on about the harbour. ".repeat(8)}` });
  for (const name of ["Zz One", "Zz Two", "Zz Three", "Zz Four", "Zz Five"]) await post(request, "api/achievements", { gameId: full, name, status: "Unlocked", unlockedOn: "2026-03-05" });
  await post(request, "api/achievements", { gameId: full, name: "Zz No Date", status: "Unlocked" });

  done = await game(request, { title: `Zz e2e finished ${STAMP}`, addedOn: "2026-01-10" });
  await post(request, `api/games/${done}/complete`, { startedOn: null, completedOn: "2026-04-10", score: 8 });

  wish = await game(request, { title: `Zz e2e wished ${STAMP}`, owned: false, addedOn: "2026-01-10" });
  fresh = await game(request, { title: `Zz e2e fresh ${STAMP}` });
});

test.afterAll(async ({ request }) => {
  for (const id of made.splice(0)) await request.delete(`api/games/${id}`, { headers: H });
});

const POSTS = [1, 2, 3, 4].map((n) => ({
  id: String(n),
  title: `Zz post ${n}`,
  url: `https://store.steampowered.com/news/app/${STEAM_APP}/view/${n}`,
  date: `2026-12-0${n}`,
  excerpt: `Zz excerpt ${n}. ${"A made-up line of news text that is long enough to be cut after two lines. ".repeat(3)}`,
}));
const mockNews = (page: Page, items: unknown[] = POSTS) => page.route(`**/api/games/${full}/news`, (r) => r.fulfill({ json: { items } }));

async function history(page: Page, id: number) {
  await page.goto(`backlog?game=${id}`);
  await page.getByRole("tab", { name: "Play history" }).click();
  const panel = page.getByRole("tabpanel");
  await expect(panel.getByRole("group", { name: "Play history view" })).toBeVisible();
  return panel;
}

test("the timeline comes first, Play time is as it was, and the choice is remembered", async ({ page }) => {
  let panel = await history(page, full);
  const view = panel.getByRole("group", { name: "Play history view" });
  await expect(view.getByRole("button", { name: "Timeline" })).toHaveAttribute("aria-pressed", "true");
  await expect(panel.getByRole("heading", { name: "March 2026" })).toBeVisible();
  await expect(panel.locator(".dw-sessions")).toHaveCount(0);

  await view.getByRole("button", { name: "Play time" }).click();
  await expect(panel.getByRole("button", { name: "Log time", exact: true })).toBeVisible();
  await expect(panel.locator(".dw-sessions li")).toHaveCount(6);
  await expect(panel.locator(".gtl-day")).toHaveCount(0);

  await page.reload();
  panel = await history(page, full);
  await expect(panel.getByRole("button", { name: "Play time" })).toHaveAttribute("aria-pressed", "true");
  await panel.getByRole("button", { name: "Timeline" }).click();
  await page.reload();
  panel = await history(page, full);
  await expect(panel.getByRole("button", { name: "Timeline" })).toHaveAttribute("aria-pressed", "true");
});

test("newest first, with filters that count, twenty days at a time", async ({ page }) => {
  const panel = await history(page, full);
  const days = panel.locator(".gtl-day");
  const chips = panel.getByRole("group", { name: "Show in the timeline" }).getByRole("button");
  // 24 days of play, 6 achievements' five dated ones, 1 note, 1 start and 1 "added".
  await expect(chips).toHaveText(["All 32", "Play 25", "Achievements 5", "Notes 1"]);
  await expect(days).toHaveCount(20);
  await expect(days.first()).toContainText("5 achievements");
  await expect(days.first()).toContainText("Zz One, Zz Two, Zz Three and 2 more");
  await expect(days.nth(1)).toContainText("Note Zz a long note");
  await expect(days.nth(2)).toContainText("Played 1h 05m");
  await expect(panel).toContainText("1 achievement has no date, so it isn't listed here.");
  await panel.getByRole("button", { name: "Show more" }).click();
  await expect(days).toHaveCount(27);
  await expect(days.nth(25)).toContainText("Started playing");
  await expect(days.last()).toContainText("Added to your games");
  await expect(panel.getByRole("button", { name: "Show more" })).toHaveCount(0);
  await expect(panel.getByRole("heading", { level: 3 })).toHaveText(["March 2026", "February 2026", "January 2026"]);

  await chips.filter({ hasText: "Play" }).click();
  await expect(days).toHaveCount(20); // back to the first twenty
  await expect(panel).not.toContainText("Zz One");
  await chips.filter({ hasText: "Achievements" }).click();
  await expect(days).toHaveCount(1);
  await expect(chips.filter({ hasText: "Achievements" })).toHaveAttribute("aria-pressed", "true");
  await chips.filter({ hasText: "Notes" }).click();
  await expect(days).toHaveCount(1);
  await expect(panel).not.toContainText("has no date");
  await expect(panel).not.toContainText(/how long to beat|% done/i);
});

test("a finished game with no tracked run, a wishlist game with prices, and a brand-new one", async ({ page }) => {
  let panel = await history(page, done);
  await expect(panel.locator(".gtl-item")).toHaveText([/Completed, scored 8\/10/, /Added to your games/]);
  await expect(panel.getByRole("group", { name: "Show in the timeline" })).toHaveCount(0);

  const point = (day: string, priceMinor: number) => ({ at: `2026-${day}T09:00:00.000Z`, priceMinor });
  await page.route(`**/api/games/${wish}/price-history**`, (r) =>
    r.fulfill({
      json: {
        currency: "GBP",
        series: [
          { store: "Steam", kind: "retail", points: [point("05-01", 3999), point("05-02", 3999), point("06-01", 1999), point("06-15", 3999)] },
          { store: "GG.deals key shops", kind: "keyshop", points: [point("05-03", 500)] },
        ],
      },
    }),
  );
  panel = await history(page, wish);
  await expect(panel.locator(".gtl-item.price")).toHaveText([/Price up to £39\.99 at Steam, was £19\.99/, /Price down to £19\.99 at Steam, was £39\.99/, /Lowest price £39\.99 at Steam/]);
  await expect(panel).not.toContainText("£5.00");
  await expect(panel.getByRole("group", { name: "Show in the timeline" })).toHaveCount(0); // one kind only

  panel = await history(page, fresh);
  await expect(panel.getByRole("heading", { name: "Nothing to show yet" })).toBeVisible();
  await expect(panel.locator(".gtl-item")).toHaveCount(0);
});

test("Overview's All play history opens on Play time and leaves your choice alone", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("gt-open-classic", "middle"));
  await page.goto(`backlog?game=${full}`);
  await page.getByRole("button", { name: "All play history" }).click();
  const panel = page.getByRole("tabpanel");
  await expect(panel.getByRole("button", { name: "Play time" })).toHaveAttribute("aria-pressed", "true");
  await expect(panel.locator(".dw-sessions li").first()).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("gt.history.view"))).toBeNull();
  await page.getByRole("tab", { name: "Overview" }).click();
  await page.getByRole("tab", { name: "Play history" }).click();
  await expect(panel.getByRole("button", { name: "Timeline" })).toHaveAttribute("aria-pressed", "true");
});

test("latest news: three posts at the foot of Overview, and nothing when there is nothing", async ({ page }) => {
  await mockNews(page);
  await page.goto(`backlog?game=${full}`);
  const news = page.getByRole("region", { name: "Latest news" });
  await expect(news.getByRole("listitem")).toHaveCount(3);
  const first = news.getByRole("link", { name: "Zz post 1" });
  await expect(first).toHaveAttribute("href", POSTS[0]!.url);
  await expect(first).toHaveAttribute("target", "_blank");
  await expect(first).toHaveAttribute("rel", "noopener noreferrer");
  await expect(news.getByRole("listitem").first()).toContainText("1 Dec 2026");
  await expect(news.getByRole("link", { name: "All news on Steam" })).toHaveAttribute("href", `https://store.steampowered.com/news/app/${STEAM_APP}`);
  // Two lines of the excerpt, no more.
  const lines = await news.locator("li p").first().evaluate((p) => p.clientHeight / parseFloat(getComputedStyle(p).lineHeight));
  expect(Math.round(lines)).toBe(2);
  // At the end of the last column.
  expect(await news.evaluate((e) => e.parentElement!.lastElementChild === e)).toBe(true);

  // This server has lookups off, so without the answer above there is nothing at all.
  await page.unroute(`**/api/games/${full}/news`);
  for (const answer of [null, { items: [] }]) {
    if (answer) await mockNews(page, answer.items);
    const got = page.waitForResponse(`**/api/games/${full}/news`);
    await page.reload();
    await got;
    await expect(page.getByRole("heading", { name: "Links" })).toBeVisible();
    await expect(news).toHaveCount(0);
  }

  const asked: string[] = [];
  page.on("request", (r) => r.url().includes("/news") && asked.push(r.url()));
  await page.goto(`backlog?game=${done}`);
  await expect(page.getByRole("heading", { name: "Links" })).toBeVisible();
  expect(asked).toEqual([]);
});

for (const style of LOOKS) {
  test(`${style}: fits at phone and desktop width, with 44px targets on the phone`, async ({ page }) => {
    await page.addInitScript((s) => {
      localStorage.setItem("gt-style", s);
      localStorage.setItem("gt-theme", "dark");
    }, style);
    await mockNews(page);
    for (const size of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
      await page.setViewportSize(size);
      const over = () =>
        page.evaluate(() => Math.max(...[document.documentElement, ...document.querySelectorAll<HTMLElement>(".dw-scroll, .dw-pane, .gtl, .dw-news")].map((e) => e.scrollWidth - e.clientWidth)));
      const tall = async (selector: string) => {
        if (size.width !== 390) return;
        const boxes = await page.locator(selector).evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => [r.width, r.height]));
        expect(boxes.length, selector).toBeGreaterThan(0);
        for (const [w, h] of boxes) expect(Math.min(w!, h!), `${style} ${selector}: ${w}x${h}`).toBeGreaterThanOrEqual(43.9);
      };
      await page.goto(`backlog?game=${full}`);
      await expect(page.locator("html")).toHaveAttribute("data-style", style);
      await expect(page.getByRole("region", { name: "Latest news" })).toBeVisible();
      expect(await over(), `${style} overview at ${size.width}`).toBeLessThanOrEqual(0);
      await tall(".dw-news a");
      await page.getByRole("tab", { name: "Play history" }).click();
      const panel = page.getByRole("tabpanel");
      await expect(panel.locator(".gtl-day").first()).toBeVisible();
      expect(await over(), `${style} timeline at ${size.width}`).toBeLessThanOrEqual(0);
      await tall(".gtl-switch button");
      await tall(".gtl-chips button");
      await tall(".gtl-more");
      // The chosen chip is filled, so it doesn't look like the others.
      const fill = (pressed: boolean) => panel.locator(`.gtl-chips .chip[aria-pressed="${pressed}"]`).first().evaluate((e) => getComputedStyle(e).backgroundColor);
      expect(await fill(true), `${style} chosen chip`).not.toBe(await fill(false));
    }
  });
}

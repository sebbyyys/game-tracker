/**
 * Calendar → Releases: the switch in the URL, month and year sections, Out recently, the Coming soon link and phones.
 * Makes its own games and deletes them afterwards. Only the server's lookups set exact release dates (no API does), so the
 * tests that need dates answer /api/releases/upcoming for those games; the year-only test uses the real answer.
 */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });
test.describe.configure({ mode: "serial" });
const H = { "x-gt-client": "e2e" };
const stamp = Date.now();
const titles = { soon: `R29 soon ${stamp}`, later: `R29 later ${stamp}`, year: `R29 year ${stamp}`, out: `R29 out ${stamp}` };
const ids = {} as Record<keyof typeof titles, number>;
/** The server's date, so midnight and time zones can't move it. */
let today = "";

const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);
const plus = (n: number) => new Date(utc(today).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const monthName = (iso: string) => utc(iso).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const weekday = (iso: string) => utc(iso).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" });
const nextYear = () => Number(today.slice(0, 4)) + 1;

async function create(request: APIRequestContext, key: keyof typeof titles, data: Record<string, unknown>) {
  const res = await request.post("api/games", { headers: H, data: { title: titles[key], ...data } });
  expect(res.ok(), await res.text()).toBe(true);
  ids[key] = (await res.json()).result.id;
}

test.beforeAll(async ({ request }) => {
  today = (await (await request.get("healthz")).json()).today;
  await create(request, "soon", { owned: false });
  await create(request, "later", { owned: true });
  await create(request, "year", { owned: false, releaseYear: nextYear() });
  await create(request, "out", { owned: true });
});

test.afterAll(async ({ request }) => {
  for (const id of Object.values(ids)) await request.delete(`api/games/${id}`, { headers: H });
});

const release = (key: keyof typeof titles, days: number | null, owned: boolean) => ({
  gameId: ids[key],
  title: titles[key],
  releaseDate: days === null ? null : plus(days),
  releaseYear: days === null ? nextYear() : Number(plus(days).slice(0, 4)),
  owned,
  status: "backlog",
});

/** Answers the releases endpoint, with `recent` only when asked for, as the server does. */
async function mockReleases(page: Page, items: unknown[], recent: unknown[] = []) {
  await page.route(/\/api\/releases\/upcoming/, (r) =>
    r.fulfill({ json: { today, items, ...(r.request().url().includes("recentDays=30") ? { recent } : {}) } }),
  );
}
const dated = () => [release("soon", 1, false), release("later", 70, true), release("year", null, false)];
const row = (page: Page, key: keyof typeof titles) => page.locator(`.rel-row[data-game-id="${ids[key]}"]`);
const show = (page: Page, name: "Played" | "Releases") => page.getByRole("group", { name: "Show" }).getByRole("button", { name });

test("Played is the default, Releases lives in the URL and Back returns", async ({ page }) => {
  await page.goto("calendar");
  await expect(show(page, "Played")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".cal-month")).toBeVisible();
  await expect(page.locator(".rel")).toHaveCount(0);

  await show(page, "Releases").click();
  await expect(page).toHaveURL(/show=releases/);
  await expect(show(page, "Releases")).toBeFocused();
  await expect(row(page, "year")).toBeVisible();
  await expect(page.locator(".cal-month")).toHaveCount(0);
  await page.reload();
  await expect(show(page, "Releases")).toHaveAttribute("aria-pressed", "true");

  await page.goBack();
  await expect(page).not.toHaveURL(/show=/);
  await expect(page.locator(".cal-month")).toBeVisible();
});

test("a game with only a year sits under that year and opens its drawer", async ({ page }) => {
  await page.goto("calendar?show=releases");
  const section = page.locator("section.pn", { has: page.getByRole("heading", { name: `${nextYear()}, date not announced` }) });
  await expect(section.locator(`.rel-row[data-game-id="${ids.year}"]`)).toContainText("On your wishlist");
  // Escape only counts once the drawer (its own chunk) has loaded and shows the game.
  const closeDrawer = async () => {
    await expect(page).toHaveURL(new RegExp(`game=${ids.year}`));
    await expect(page.getByRole("dialog", { name: titles.year })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page).not.toHaveURL(/game=/);
    await expect(page).toHaveURL(/show=releases/);
  };
  // the whole row is the target, not just the title
  await row(page, "year").click({ position: { x: 30, y: 30 } });
  await closeDrawer();
  await row(page, "year").getByRole("button", { name: titles.year }).press("Enter");
  await closeDrawer();
  await row(page, "year").click({ button: "right" });
  await expect(page.getByRole("menu", { name: `Actions for ${titles.year}` })).toBeVisible();
});

test("months, countdowns and labels match the Coming soon card it links from", async ({ page }) => {
  await mockReleases(page, dated(), [release("out", -3, true)]);
  await page.goto("./");
  const card = page.getByRole("region", { name: "Coming soon" });
  await expect(card).toBeVisible();
  // Classic keeps the card to one line for the soonest game; the rest are one press away.
  await card.getByRole("button", { name: /^Show all/ }).click();
  const seen: Record<string, { date: string; countdown: string }> = {};
  for (const key of ["soon", "later"] as const) {
    const when = card.locator(".cs-row", { hasText: titles[key] }).locator(".cs-when");
    seen[key] = { date: await when.locator("b").innerText(), countdown: await when.locator("span").innerText() };
  }
  await card.getByRole("link", { name: "All releases" }).click();
  await expect(page).toHaveURL(/calendar\?show=releases/);

  await expect(row(page, "soon").locator(".rel-when b")).toHaveText(`${weekday(plus(1))} ${seen.soon!.date}`);
  await expect(row(page, "soon").locator(".rel-when span")).toHaveText(seen.soon!.countdown);
  await expect(row(page, "later").locator(".rel-when b")).toHaveText(`${weekday(plus(70))} ${seen.later!.date}`);
  await expect(row(page, "later").locator(".rel-when span")).toHaveText("in 70 days");
  await expect(row(page, "soon")).toContainText("On your wishlist");
  await expect(row(page, "later")).toContainText("In your backlog");
  await expect(row(page, "soon")).toHaveClass(/soon/);
  await expect(row(page, "later")).not.toHaveClass(/soon/);
  const months = [...new Set([today, plus(1), plus(70)].map(monthName))];
  await expect(page.locator(".rel > section h2")).toHaveText([...months, `${nextYear()}, date not announced`]);
});

test("this month stays when empty, and Out recently starts closed", async ({ page }) => {
  await mockReleases(page, [release("later", 70, true)], [release("out", -3, true)]);
  await page.goto("calendar?show=releases");
  const first = page.locator(".rel > section").first();
  await expect(first.getByRole("heading")).toHaveText(monthName(today));
  const sameMonth = plus(-3).slice(0, 7) === today.slice(0, 7);
  await expect(first.locator(".rel-none")).toHaveText(sameMonth ? "Nothing else out this month." : "Nothing out this month.");

  const recent = page.locator("details.rel-recent");
  await expect(recent).not.toHaveAttribute("open", "");
  await expect(row(page, "out")).toBeHidden();
  await recent.locator("summary").click();
  await expect(row(page, "out")).toContainText("3 days ago");
  await expect(row(page, "out")).toContainText("In your backlog");
});

test("with nothing coming there is one sentence and a way to the Wishlist", async ({ page }) => {
  await mockReleases(page, []);
  await page.goto("calendar?show=releases");
  await expect(page.getByRole("heading", { name: "None of your games are waiting to come out." })).toBeVisible();
  await expect(page.locator(".rel > section, details.rel-recent")).toHaveCount(0);
  await page.locator(".rel").getByRole("link", { name: "Open the Wishlist" }).click();
  await expect(page.getByRole("heading", { name: "Wishlist", level: 1 })).toBeVisible();
});

for (const width of [390, 360]) {
  test(`phone at ${width}: one column, big targets, no sideways scroll`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await mockReleases(page, dated(), [release("out", -3, true)]);
    await page.goto("calendar?show=releases");
    await expect(row(page, "soon")).toBeVisible();
    await page.locator("details.rel-recent summary").click();
    await expect(row(page, "out")).toBeVisible();
    for (const target of [show(page, "Played"), show(page, "Releases"), row(page, "soon"), row(page, "year"), row(page, "out"), page.locator("details.rel-recent summary")]) {
      expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    const lefts = await page.locator(".rel > *").evaluateAll((els) => new Set(els.map((e) => Math.round(e.getBoundingClientRect().left))).size);
    expect(lefts).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await page.goto("./");
    const link = page.getByRole("region", { name: "Coming soon" }).getByRole("link", { name: "All releases" });
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });
}

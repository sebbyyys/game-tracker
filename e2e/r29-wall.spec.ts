/**
 * Round 29: Completed's cover wall. Read-only: the Completed view is reshaped in the browser (several years, a game with no
 * date, pictures) and only view choices are written to localStorage.
 */
import { expect, test, type Page } from "@playwright/test";
import { pickOption } from "./select-helpers.ts";

test.use({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });

type Row = { game: { id: number; title: string; artKinds: string[]; steamAppId: number | null }; completion: { id: number } | null; row: { year: number; completedOn: string; score: number | null; playedMin: number | null; hundredPercent: boolean | null } | null };
type View = { today: string; rows: Row[] };

async function signIn(page: Page) {
  await page.goto("./");
  const status = await (await page.request.get("api/auth/status")).json();
  if (status.authMode === "password" && !status.signedIn) {
    test.skip(!process.env.E2E_PASSWORD, "Instance needs a password: set E2E_PASSWORD");
    await page.getByLabel("Username").fill(process.env.E2E_USERNAME ?? "admin");
    await page.getByLabel("Password").fill(process.env.E2E_PASSWORD!);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  }
}

/** The real completions spread over three years, newest first, the last one without a record, and no pictures. */
async function shape(page: Page): Promise<View> {
  const real = (await (await page.request.get("api/views/completed")).json()) as View;
  const withRecord = real.rows.filter((r) => r.row);
  expect(withRecord.length).toBeGreaterThan(5);
  const years = [2026, 2025, 2023];
  const rows: Row[] = withRecord.map((r, i) => {
    const year = years[Math.floor((i / withRecord.length) * years.length)]!;
    return { ...r, game: { ...r.game, artKinds: [] }, row: { ...r.row!, year, completedOn: `${year}${r.row!.completedOn.slice(4)}` } };
  });
  rows.sort((a, b) => b.row!.completedOn.localeCompare(a.row!.completedOn));
  const last = rows.pop()!;
  rows.push({ game: last.game, completion: null, row: null });
  return { today: real.today, rows };
}

async function open(page: Page, view: (v: View) => View = (v) => v, choice = "wall"): Promise<View> {
  await signIn(page);
  const data = view(await shape(page));
  await page.route("**/api/views/completed", (r) => r.fulfill({ json: data }));
  await page.evaluate((c) => localStorage.setItem("gt.completed.view", c), choice);
  await page.goto("completed");
  if (choice === "wall") await expect(page.locator(".cw-art").first()).toBeVisible();
  return data;
}

const headings = (page: Page) => page.locator(".cw-year");
const shownTitles = (page: Page) => page.locator(".gl-wall .cw-info-t").allTextContents();
const hours = (rows: Row[]) => {
  const m = rows.reduce((s, r) => s + (r.row?.playedMin ?? 0), 0);
  return `${Math.floor(m / 60).toLocaleString("en-GB")}h ${String(m % 60).padStart(2, "0")}m`;
};

test("the wall is a third view, and the choice is remembered", async ({ page }) => {
  await open(page, (v) => v, "table");
  const group = page.getByRole("group", { name: "View" });
  await group.getByRole("button", { name: "Wall view" }).click();
  await expect(group.getByRole("button", { name: "Wall view" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".cw-art").first()).toBeVisible();
  await expect(page.getByRole("table")).toHaveCount(0);
  await page.reload();
  await expect(group.getByRole("button", { name: "Wall view" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".cw-art").first()).toBeVisible();
  await group.getByRole("button", { name: "Table view" }).click();
  await expect(page.getByRole("table")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("gt.completed.view"))).toBe("table");
});

test("covers are grouped by year, and each year's figures are the table's", async ({ page }) => {
  const data = await open(page);
  // The wall starts on every year.
  await expect(page.getByRole("group", { name: "Year" }).getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
  await expect(headings(page)).toHaveText([/^2026/, /^2025/, /^2023/, /^No date/]);
  await expect(page.locator(".gl-wall .gl-card")).toHaveCount(data.rows.length);
  await expect(page.locator(".status")).toContainText(`${data.rows.length} games`);
  const bySection: { year: string; heading: string }[] = [];
  for (const year of ["2026", "2025", "2023"]) {
    const rows = data.rows.filter((r) => String(r.row?.year) === year);
    const heading = headings(page).filter({ hasText: year });
    await expect(heading).toContainText(`${rows.length} games`);
    if (rows.some((r) => r.row!.playedMin != null)) await expect(heading).toContainText(`${hours(rows)} logged`);
    await expect(page.getByRole("list", { name: `Completed games: ${year}` }).getByRole("listitem")).toHaveCount(rows.length);
    bySection.push({ year, heading: (await heading.textContent())! });
  }
  await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Table view" }).click();
  for (const { year, heading } of bySection) {
    await page.getByRole("group", { name: "Year" }).getByRole("button", { name: year }).click();
    const n = Number(/(\d+) games?/.exec(heading)![1]);
    await expect(page.locator(".status")).toContainText(`${n} games`);
    await expect(page.locator(".sheet tbody tr")).toHaveCount(n);
    const logged = /([\d,]+h \d+m) logged/.exec(heading)?.[1];
    if (logged) await expect(page.locator(".status")).toContainText(`${logged} logged`);
  }
});

test("search and the year buttons filter the wall", async ({ page }) => {
  const data = await open(page);
  const title = data.rows[0]!.game.title;
  const matches = data.rows.filter((r) => r.game.title.toLowerCase().includes(title.toLowerCase()));
  await page.getByRole("searchbox", { name: "Search completed titles" }).fill(title);
  await expect(page.locator(".gl-wall .gl-card")).toHaveCount(matches.length);
  await expect(headings(page).first()).toContainText(`${matches.filter((r) => r.row?.year === data.rows[0]!.row!.year).length} game`);
  await page.getByRole("searchbox", { name: "Search completed titles" }).fill("no such game at all");
  await expect(page.locator(".gl-wall .gl-card")).toHaveCount(0);
  await expect(page.locator(".gl-empty")).toBeVisible();
  await page.getByRole("searchbox", { name: "Search completed titles" }).fill("");
  await page.getByRole("group", { name: "Year" }).getByRole("button", { name: "2025" }).click();
  await expect(headings(page)).toHaveText([/^2025/]);
  await expect(page.locator(".gl-wall .gl-card")).toHaveCount(data.rows.filter((r) => r.row?.year === 2025).length);
});

test("another sort gives one ungrouped wall in that order", async ({ page }) => {
  const data = await open(page);
  await pickOption(page, page.getByRole("combobox", { name: "Sort by" }), "Title");
  await expect(headings(page)).toHaveCount(0);
  const collator = new Intl.Collator("en-GB", { numeric: true });
  const sorted = data.rows.map((r) => r.game.title).sort((a, b) => collator.compare(a.toLowerCase(), b.toLowerCase()));
  await expect.poll(() => shownTitles(page)).toEqual(sorted);
  await pickOption(page, page.getByRole("combobox", { name: "Sort by" }), "Completed on");
  await expect(headings(page).first()).toBeVisible();
});

test("keyboard: move along the shelf, see the details, open the game", async ({ page }) => {
  const data = await open(page);
  const cards = page.locator(".gl-wall .gl-open");
  const info = (i: number) => page.locator(".gl-wall .cw-info").nth(i);
  await expect(info(1)).toHaveCSS("opacity", "0");
  await cards.first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(cards.nth(1)).toBeFocused();
  await expect(info(1)).toHaveCSS("opacity", "1");
  await expect(info(1)).toContainText(data.rows[1]!.game.title);
  await expect(info(1)).toContainText(/Finished \d+ \w{3}/);
  await expect(info(1)).toContainText(/played|Hours not logged/);
  await expect(info(1)).toContainText(/Run \d+/);
  await expect(cards.nth(1)).toHaveAccessibleDescription(/Finished .*Run \d+/s);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`[?&]game=${data.rows[1]!.game.id}\\b`));
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).not.toHaveURL(/game=/);
});

test("a focused cover lifts, except with reduced motion", async ({ page }) => {
  await open(page);
  const art = page.locator(".gl-wall .cw-art").nth(1);
  await page.locator(".gl-wall .gl-open").first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(art).toHaveCSS("translate", "0px -4px");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(art).toHaveCSS("translate", "none");
});

test("covers without a picture carry the title, and have a name with score and year", async ({ page }) => {
  const data = await open(page);
  await expect(page.locator(".gl-wall .cw-none")).toHaveCount(data.rows.length);
  await expect(page.locator(".gl-wall img")).toHaveCount(0);
  for (const [i, r] of [0, data.rows.length - 1].map((i) => [i, data.rows[i]!] as const)) {
    await expect(page.locator(".gl-wall .cw-name").nth(i)).toHaveText(r.game.title);
    await expect(page.locator(".gl-wall .cw-name").nth(i)).toBeVisible();
    const score = r.row?.score == null ? "not scored" : `score ${r.row.score} out of 10`;
    const when = r.row ? `finished in ${r.row.year}` : "no finish date";
    await expect(page.locator(".gl-wall .gl-open").nth(i)).toHaveAccessibleName(`${r.game.title}, ${score}, ${when}${r.row?.hundredPercent ? ", 100%" : ""}`);
  }
  await expect(page.locator(".gl-wall .cw-score")).toHaveCount(data.rows.filter((r) => r.row?.score != null).length);
  await expect(page.locator(".gl-wall .cw-100")).toHaveCount(data.rows.filter((r) => r.row?.hundredPercent).length);
});

const picture = (w: number, h: number) => ({ contentType: "image/svg+xml", body: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="teal"/></svg>` });
const withHeader = (v: View): View => ({ ...v, rows: v.rows.map((r, i) => (i === 0 ? { ...r, game: { ...r.game, artKinds: ["header"], steamAppId: 620 } } : r)) });

test("a Steam header fills its tile, and no tall cover is asked for with lookups off", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (r) => r.url().includes("/api/gameinfo/") && asked.push(r.url()));
  await page.route("**/api/enrich", (r) => r.fulfill({ json: { enabled: false, queued: 0, paused: false } }));
  await page.route("**/api/games/*/art/header*", (r) => r.fulfill(picture(460, 215)));
  await open(page, withHeader);
  const first = page.locator(".gl-wall .cw-img").first();
  await expect(first.locator("img.cw-pic.on")).toHaveCSS("object-fit", "cover");
  await expect(first.locator(".cw-bg")).toHaveCount(0);
  expect(asked).toEqual([]);
});

test("with lookups on, Steam's tall cover replaces its header, but not another picture", async ({ page }) => {
  await page.route("**/api/enrich", (r) => r.fulfill({ json: { enabled: true, queued: 0, paused: false } }));
  await page.route("**/api/gameinfo/steam-cover/*", (r) => r.fulfill(picture(600, 900)));
  await page.route("**/api/games/*/art/header*", (r) => r.fulfill(picture(460, 215)));
  await open(page, withHeader);
  const first = page.locator(".gl-wall .cw-img").first();
  await expect(first.locator("img.cw-tall.on")).toHaveAttribute("src", /steam-cover\/620$/);
  await expect(first.locator("img.cw-pic")).toHaveCount(0);
  // Your own box art (not Steam's shape) stays.
  await page.route("**/api/games/*/art/header*", (r) => r.fulfill(picture(600, 900)));
  await page.reload();
  await expect(first.locator("img.cw-pic.on")).toHaveCount(1);
  await expect(first.locator("img.cw-tall")).toHaveCount(0);
});

for (const width of [390, 360]) {
  test.describe(`phone ${width}`, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true });

    test("three covers a row, titles under pictures, no sideways scroll", async ({ page }) => {
      await page.route("**/api/games/*/art/header*", (r) => r.fulfill(picture(460, 215)));
      await open(page, withHeader);
      const cards = page.locator(".gl-wall").first().locator(".gl-card");
      const [a, b, c, d] = await Promise.all([0, 1, 2, 3].map(async (i) => (await cards.nth(i).boundingBox())!));
      expect(Math.abs(a!.y - c!.y)).toBeLessThan(2);
      expect(Math.abs(a!.y - b!.y)).toBeLessThan(2);
      expect(d!.y).toBeGreaterThan(a!.y + 50);
      await expect(cards.first().locator(".cw-cap")).toBeVisible();
      await expect(cards.nth(1).locator(".cw-cap")).toBeHidden();
      await expect(page.getByRole("group", { name: "View" }).getByRole("button", { name: "Wall view" })).toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    });
  });
}

/**
 * The browser demo (apps/demo) built and served the way GitHub Pages serves it, under a subpath.
 * Skipped unless DEMO_URL is set, so the normal e2e run against the real app ignores it:
 *
 *   pnpm --filter demo build
 *   node apps/demo/scripts/serve-pages.mjs 4173 /game-tracker/ &
 *   DEMO_URL=http://127.0.0.1:4173/game-tracker/ pnpm exec playwright test e2e/demo.spec.ts
 */
import { readFileSync } from "node:fs";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";

const DEMO_URL = process.env.DEMO_URL;
test.skip(!DEMO_URL, "Set DEMO_URL to the served demo (for example http://127.0.0.1:4173/game-tracker/).");
// A trailing slash, so relative paths stay under the subpath.
test.use({ baseURL: DEMO_URL ? DEMO_URL.replace(/\/?$/, "/") : undefined });

const json = <T>(path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")) as T;
/** The bundled covers in manifest order (a demo game's artVersion is its 1-based position) and the icon of each achievement. */
const covers = Object.values(json<Record<string, { slug: string }>>("../apps/demo/public/covers/manifest.json"));
const { demoIcons } = json<{ demoIcons: Record<string, string> }>("../apps/demo/seed/demo-seed.json");

/** Collects console errors and every request that leaves the demo's own origin. */
function watch(page: Page, context: BrowserContext) {
  const errors: string[] = [];
  const external: string[] = [];
  const origin = new URL(DEMO_URL!).origin;
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    // GitHub Pages answers a deep link with 404.html and status 404; the browser logs that document itself.
    if (/Failed to load resource.*404/.test(m.text()) && m.location().url.startsWith(origin) && !/\/assets\//.test(m.location().url)) return;
    errors.push(m.text());
  });
  context.on("request", (r) => {
    const u = new URL(r.url());
    if ((u.protocol === "http:" || u.protocol === "https:") && u.origin !== origin) external.push(r.url());
  });
  return { errors, external };
}

const ready = (page: Page) => expect(page.getByRole("link", { name: /^Backlog/ }).first()).toBeVisible({ timeout: 60_000 });
const nav = (page: Page, name: RegExp) => page.getByRole("link", { name }).first().click();

/** Calls the in-browser API the same way the app does (through the page's fetch). */
const api = <T = unknown>(page: Page, path: string, init: { method?: string } = {}) =>
  page.evaluate(
    async ([p, i]) => {
      const res = await fetch(document.baseURI + p.replace(/^\//, ""), { ...i, headers: { "x-gt-client": "web" } });
      return { status: res.status, body: (await res.json().catch(() => null)) as T };
    },
    [path, init] as const,
  );

/** What is wrong with the pictures on the page: broken ones, and game tiles that fell back to initials. */
const pictureProblems = (page: Page) =>
  page.evaluate(() => {
    const images = [...document.images];
    for (const i of images) i.loading = "eager"; // so pictures further down load without scrolling
    return {
      broken: images.filter((i) => !(i.complete && i.naturalWidth > 0)).map((i) => i.src),
      initials: [...document.querySelectorAll('.gart[data-art="none"]')].map((e) => e.textContent),
    };
  });

const UPDATED = "The demo was updated, so it started over.";
const REFRESHED = "The demo started over with fresh dates.";

/** The demo's own test hook: pretend this browser was seeded `ago` days ago (null: before the day was stored). */
const setSeedDay = (page: Page, ago: number | null) =>
  page.evaluate((n) => {
    const day = new Date();
    day.setDate(day.getDate() - (n ?? 0));
    return fetch(document.baseURI + "api/demo/seed-day", { method: "PUT", headers: { "x-gt-client": "web", "content-type": "application/json" }, body: JSON.stringify({ day: n === null ? null : day.toLocaleDateString("en-CA") }) });
  }, ago);

/** Add time lives in the game drawer now: open the first Now playing game from the dashboard and log 30m. */
async function addThirtyFromDrawer(page: Page) {
  // Classic shows the Now playing band, Midnight the Continue playing panel with a Details button.
  await page.locator(".pband .pr-title button").or(page.getByRole("button", { name: "Details", exact: true })).first().click();
  const collapsed = page.locator(".chips .addtime").first();
  if (await collapsed.isVisible()) await collapsed.click();
  await page.getByRole("button", { name: /^Add 30m to / }).first().click();
  await page.keyboard.press("Escape");
}

const sessionMinutes = async (page: Page) => {
  const { body } = await api<{ minutes: number }[]>(page, "/api/sessions");
  return body.reduce((n, s) => n + s.minutes, 0);
};

test("Export everything downloads the ZIP in the demo too", async ({ page }) => {
  await page.goto("settings#backup");
  await ready(page);
  const [download] = await Promise.all([page.waitForEvent("download"), page.locator("#backup").getByRole("link", { name: "Export everything" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^game-tracker-export-\d{4}-\d\d-\d\d\.zip$/);
  const zip = readFileSync(await download.path());
  expect(zip.readUInt32LE(0)).toBe(0x04034b50);
  for (const name of ["README.txt", "games.csv", "lists.csv", "game-tracker-backup-"]) expect(zip.includes(name)).toBe(true);
});

test("first load seeds the data and every page renders without errors or outside requests", async ({ page, context }) => {
  const seen = watch(page, context);
  await page.goto("");
  await ready(page);
  await expect(page.getByText("Demo: everything here is made up and stays in your browser.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Get Game Tracker" })).toHaveAttribute("href", /github\.com/);
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();

  const counts = (await api<Record<string, number>>(page, "/api/counts")).body;
  expect(counts.backlog).toBeGreaterThan(0);
  expect(counts.playing).toBeGreaterThan(0);
  expect(counts.completed).toBeGreaterThan(0);
  expect(counts.wishlist).toBeGreaterThan(0);
  // Play sessions reach today, so the current week is never empty, even on a Monday.
  const today = await page.evaluate(() => new Date().toLocaleDateString("en-CA"));
  expect((await api<{ playedOn: string }[]>(page, "/api/sessions")).body.map((x) => x.playedOn)).toContain(today);

  for (const [link, heading] of [
    [/^Backlog/, "Backlog"],
    [/^Now playing/, "Now playing"],
    [/^Completed/, "Completed"],
    [/^Lists/, "Lists"],
    [/^Wishlist/, "Wishlist"],
    [/^Achievements/, "Achievements"],
    [/^Settings/, "Settings"],
    [/^Dashboard/, "Dashboard"],
  ] as const) {
    await nav(page, link);
    await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
    await page.waitForTimeout(400); // let the page's queries settle so a late error would show
  }
  await nav(page, /^Lists/);
  await expect(page.getByRole("link", { name: /All-time favourites/ })).toBeVisible();
  await expect(page.getByRole("list", { name: "Best of all time" }).getByRole("listitem").first()).toBeVisible();
  // Covers are bundled files from the site's own origin; the app's /api/.../art URLs are never used.
  expect(await page.locator("img[src*='/api/']").count()).toBe(0);
  for (const [link, heading] of [[/^Backlog/, "Backlog"], [/^Dashboard/, "Dashboard"]] as const) {
    await nav(page, link);
    await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => [...document.querySelectorAll<HTMLImageElement>("img[src*='covers/']")].filter((i) => i.naturalWidth > 0).length), { message: `${heading} covers loaded`, timeout: 15_000 })
      .toBeGreaterThanOrEqual(heading === "Backlog" ? 5 : 3);
  }

  expect(seen.errors).toEqual([]);
  expect(seen.external).toEqual([]);
});

test("every seeded game has art, every achievement an icon, and no main page has a missing picture", async ({ page, context }) => {
  const seen = watch(page, context);
  await page.goto("");
  await ready(page);
  const served = async (path: string, type: string) => (await page.request.get(path)).headers()["content-type"]?.startsWith(type);

  // Every seeded game, not only the ones a page happens to show.
  const games = (await api<{ title: string; artVersion: number; artKinds: string[] }[]>(page, "/api/games")).body;
  expect(games.length).toBeGreaterThan(40);
  const noArt: string[] = [];
  for (const g of games) {
    const cover = covers[g.artVersion - 1];
    if (!cover || !g.artKinds.includes("header")) noArt.push(g.title);
    else for (const kind of g.artKinds) if (!(await served(`covers/${cover.slug}/${kind}.jpg`, "image/jpeg"))) noArt.push(`${g.title} ${kind}`);
  }
  expect(noArt).toEqual([]);

  const achievements = (await api<{ name: string; hasIcon: boolean }[]>(page, "/api/achievements")).body;
  expect(achievements.length).toBeGreaterThanOrEqual(60);
  expect(achievements.filter((a) => !a.hasIcon || !demoIcons[a.name]).map((a) => a.name)).toEqual([]);
  const noIcon: string[] = [];
  for (const motif of new Set(Object.values(demoIcons)))
    for (const file of [`${motif}.svg`, `${motif}-locked.svg`]) if (!(await served(`art/ach/${file}`, "image/svg+xml"))) noIcon.push(file);
  expect(noIcon).toEqual([]);

  for (const [link, heading, atLeast] of [
    [/^Dashboard/, "Dashboard", 5],
    [/^Now playing/, "Now playing", 5],
    [/^Backlog/, "Backlog", 10],
    [/^Wishlist/, "Wishlist", 10],
    [/^Completed/, "Completed", 10],
    [/^Lists/, "Lists", 10],
    [/^Achievements/, "Achievements", 10],
  ] as const) {
    await nav(page, link);
    await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
    await expect.poll(() => page.locator("main img").count(), { message: `${heading} pictures`, timeout: 15_000 }).toBeGreaterThanOrEqual(atLeast);
    await expect.poll(() => pictureProblems(page), { message: heading, timeout: 15_000 }).toEqual({ broken: [], initials: [] });
  }

  // Achievements (the page still open): the demo's own icons, in colour when unlocked and grey when locked.
  const icons = await page.locator("img.ach-ico").evaluateAll((list) => list.map((i) => (i as HTMLImageElement).src));
  expect(icons.filter((src) => !src.includes("/art/ach/"))).toEqual([]);
  expect(icons.some((src) => src.endsWith("-locked.svg"))).toBe(true);
  expect(icons.some((src) => !src.endsWith("-locked.svg"))).toBe(true);
  await expect(page.locator("img[src*='art/avatar.svg']").first()).toBeVisible();

  expect(seen.errors).toEqual([]);
  expect(seen.external).toEqual([]);
});

test("a deep link opens straight onto its page (via 404.html)", async ({ page, context }) => {
  const seen = watch(page, context);
  await page.goto("wishlist?x=1");
  await expect(page.getByRole("heading", { name: "Wishlist", level: 1 })).toBeVisible({ timeout: 60_000 });
  expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(new URL("wishlist?x=1", DEMO_URL!.replace(/\/?$/, "/")).pathname + "?x=1"); // the redirect left no "?/" behind
  await expect(page.getByRole("row").nth(2)).toBeVisible({ timeout: 60_000 }); // seeded games load, not just the page
  expect(seen.errors).toEqual([]);
  expect(seen.external).toEqual([]);
});

test("the demo notice can be dismissed and stays dismissed; Achievements has no Steam notice", async ({ page }) => {
  await page.goto("");
  await ready(page);
  const notice = page.getByText("Demo: everything here is made up and stays in your browser.");
  await expect(notice).toBeVisible();
  await page.getByRole("button", { name: "Dismiss demo notice" }).click();
  await expect(notice).toHaveCount(0);
  await page.reload();
  await ready(page);
  await expect(notice).toHaveCount(0);
  await nav(page, /^Achievements/);
  await expect(page.getByRole("heading", { name: "Achievements", level: 1 })).toBeVisible();
  await expect(page.getByText(/Steam sync is off/)).toHaveCount(0);
});

test("30 minutes of play time persists across a reload, and Reset demo restores the seed", async ({ page, context }) => {
  const seen = watch(page, context);
  await page.goto("");
  await ready(page);
  const before = await sessionMinutes(page);
  expect(before).toBeGreaterThan(0);

  await addThirtyFromDrawer(page);
  await expect.poll(() => sessionMinutes(page)).toBe(before + 30);

  await page.reload();
  await ready(page);
  expect(await sessionMinutes(page)).toBe(before + 30);

  await Promise.all([page.waitForEvent("load"), page.getByRole("button", { name: "Reset demo" }).click()]);
  await ready(page);
  await expect.poll(() => sessionMinutes(page), { timeout: 30_000 }).toBe(before);

  expect(seen.errors).toEqual([]);
  expect(seen.external).toEqual([]);
});

test("a demo seeded by an older version starts over once, with a notice, and the covers load", async ({ page, context }) => {
  const seen = watch(page, context);
  await page.goto("");
  await ready(page);
  await expect(page.getByText(UPDATED)).toBeHidden();
  const before = await sessionMinutes(page);
  await addThirtyFromDrawer(page);
  await expect.poll(() => sessionMinutes(page)).toBe(before + 30);

  // Pretend this browser holds data from an older seed (the demo's own endpoint), then come back.
  await page.evaluate(() => fetch(document.baseURI + "api/demo/seed-version", { method: "PUT", headers: { "x-gt-client": "web", "content-type": "application/json" }, body: JSON.stringify({ version: "old" }) }));
  await page.reload();
  await ready(page);
  expect(await sessionMinutes(page)).toBe(before); // back to the fresh seed (answered once the demo has started)
  await expect(page.getByText(UPDATED)).toBeVisible();
  await nav(page, /^Backlog/);
  await expect
    .poll(() => page.evaluate(() => [...document.querySelectorAll<HTMLImageElement>("img[src*='covers/']")].filter((i) => i.naturalWidth > 0).length), { timeout: 15_000 })
    .toBeGreaterThanOrEqual(5);
  await expect(page.getByText(UPDATED)).toBeHidden({ timeout: 15_000 }); // fades after ten seconds

  // The next visit is current: no second wipe, no notice.
  await page.reload();
  await ready(page);
  await expect(page.getByText(UPDATED)).toBeHidden();
  expect(seen.errors).toEqual([]);
  expect(seen.external).toEqual([]);
});

for (const [name, ago] of [["seeded 8 days ago", 8], ["with no stored seed day", null]] as const) {
  test(`a demo ${name} starts over with fresh dates`, async ({ page, context }) => {
    const seen = watch(page, context);
    await page.goto("");
    await ready(page);
    const before = await sessionMinutes(page);
    await addThirtyFromDrawer(page);
    await expect.poll(() => sessionMinutes(page)).toBe(before + 30);
    // The second case also dismissed the bar earlier: the notice still shows, then the bar goes away again.
    if (ago === null) await page.getByRole("button", { name: "Dismiss demo notice" }).click();

    await setSeedDay(page, ago);
    await page.reload();
    await ready(page);
    expect(await sessionMinutes(page)).toBe(before); // back to the fresh seed (answered once the demo has started)
    await expect(page.getByText(REFRESHED)).toBeVisible();
    if (ago === null) await expect(page.getByRole("button", { name: "Show demo notice" })).toBeVisible({ timeout: 15_000 });

    // Once is enough: the next visit leaves it alone.
    await page.reload();
    await ready(page);
    expect(await sessionMinutes(page)).toBe(before); // answered, so the demo has finished starting
    await expect(page.getByText(REFRESHED)).toBeHidden();
    expect(seen.errors).toEqual([]);
    expect(seen.external).toEqual([]);
  });
}

test("a demo seeded 2 days ago keeps what the visitor changed", async ({ page, context }) => {
  const seen = watch(page, context);
  await page.goto("");
  await ready(page);
  const before = await sessionMinutes(page);
  await addThirtyFromDrawer(page);
  await expect.poll(() => sessionMinutes(page)).toBe(before + 30);

  await setSeedDay(page, 2);
  await page.reload();
  await ready(page);
  expect(await sessionMinutes(page)).toBe(before + 30);
  await expect(page.getByText(REFRESHED)).toBeHidden();
  await expect(page.getByText(UPDATED)).toBeHidden();
  expect(seen.errors).toEqual([]);
  expect(seen.external).toEqual([]);
});

test("things that need a server say so instead of failing", async ({ page, context }) => {
  const seen = watch(page, context);
  await page.goto("");
  await ready(page);
  for (const path of ["/api/steam/sync", "/api/wishlist/prices/refresh", "/api/notifications/test", "/api/backups/run"]) {
    const r = await api<{ error: { message: string } }>(page, path, { method: "POST" });
    expect(r.status, path).toBe(503);
    expect(r.body.error.message, path).toBe("Not available in the demo.");
  }
  await nav(page, /^Wishlist/);
  await page.getByRole("button", { name: /Check prices/ }).click();
  await expect(page.getByText("Not available in the demo.").first()).toBeVisible();
  expect(seen.external).toEqual([]);
});

test("after dismissing the notice, a Demo pill brings it back with Reset demo", async ({ page }) => {
  await page.goto("./");
  await ready(page);
  await page.getByRole("button", { name: "Dismiss demo notice" }).click();
  await expect(page.getByRole("button", { name: "Reset demo" })).toHaveCount(0);
  await page.getByRole("button", { name: "Show demo notice" }).click();
  await expect(page.getByRole("button", { name: "Reset demo" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Show demo notice" })).toHaveCount(0);
});

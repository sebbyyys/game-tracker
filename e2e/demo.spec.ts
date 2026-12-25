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

  // A list can take a game's art as its cover; a picture of your own needs a server.
  await nav(page, /^Lists/);
  await page.getByRole("link", { name: /All-time favourites/ }).click();
  await page.getByRole("button", { name: "Change cover" }).click();
  const dlg = page.getByRole("dialog", { name: "Change cover" });
  await dlg.getByRole("radio", { name: "A game's art" }).check();
  await dlg.locator(".lst-arts input").first().check();
  await dlg.getByRole("button", { name: "Save cover" }).click();
  await expect(page.getByRole("img", { name: /^Cover: art from / })).toBeVisible();
  await page.getByRole("button", { name: "Change cover" }).click();
  await dlg.getByRole("radio", { name: "Your own picture" }).check();
  await dlg.getByLabel("Or choose a file").setInputFiles({ name: "me.png", mimeType: "image/png", buffer: Buffer.from("x") });
  await dlg.getByRole("button", { name: "Save cover" }).click();
  await expect(dlg.getByRole("alert")).toHaveText("Not available in the demo.");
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

// --- adding a game: the demo knows a short bundled list (apps/demo/src/lookup.ts) ------------------------------

type Added = { id: number; title: string; developers: string[] | null; genres: string[] | null; releaseDate: string | null; hltbMainMin: number | null; artVersion: number };
const gamesNamed = async (page: Page, title: string) => (await api<Added[]>(page, "/api/games")).body.filter((g) => g.title === title);
/** The page is up well before the in-browser server has started (10 seconds or more on a slow computer); it answers once it has. */
const started = (page: Page) => api(page, "/api/games");
const addDialog = async (page: Page) => {
  await page.goto("backlog?add=1");
  await ready(page);
  await started(page);
  return page.getByRole("dialog", { name: "Add game" });
};
/** The picture in `inside` for a listed game has loaded from the site's own files. */
const headerShown = (inside: ReturnType<Page["locator"]>, slug: string) =>
  expect.poll(() => inside.locator(`img[src$="covers/${slug}/header.jpg"]`).first().evaluate((i) => (i as HTMLImageElement).naturalWidth).catch(() => 0), { message: slug }).toBeGreaterThan(0);

test("adding a listed game fills in its cover, developer, genres and length; undo takes it away", async ({ page, context }) => {
  const seen = watch(page, context);
  const dlg = await addDialog(page);
  await expect(dlg.getByText(/This demo knows \d+ well-known games; the real app looks up any game\./)).toBeVisible();
  await expect(dlg.getByRole("group", { name: "Titles to try" }).getByRole("button")).toHaveCount(3);

  // All by keyboard: type, Enter on the first result, Enter on Add.
  const box = dlg.getByRole("combobox", { name: "Search for a game" });
  await expect(box).toBeFocused();
  await box.fill("half life");
  const first = dlg.getByRole("option").first();
  await expect(first).toContainText("Half-Life 2");
  await expect(first).toContainText("Main story");
  await headerShown(first, "half-life-2");
  await box.press("Enter");
  await expect(dlg.getByLabel("Title")).toHaveValue("Half-Life 2");
  await expect(dlg.getByLabel("Genre")).not.toHaveValue("");
  await expect(dlg.getByLabel("HLTB main story")).toHaveValue("13h 00m");
  await dlg.getByRole("button", { name: "Add game" }).press("Enter");

  const toast = page.locator(".toast", { hasText: "Half-Life 2 added" });
  await expect(toast).toBeVisible();
  const [game] = await gamesNamed(page, "Half-Life 2");
  expect(game).toMatchObject({ developers: ["Valve"], hltbMainMin: 780, releaseDate: "2004-11-16" });
  expect(game!.genres!.length).toBeGreaterThan(0);
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await gamesNamed(page, "Half-Life 2")).length).toBe(0);

  // Again, this time looking at the game itself.
  const again = await addDialog(page);
  await again.getByRole("combobox").fill("half-life");
  await again.getByRole("option").first().click();
  await again.getByRole("button", { name: "Add game" }).click();
  await expect(page.locator(".toast", { hasText: "Half-Life 2 added" }).last()).toBeVisible();
  const [added] = await gamesNamed(page, "Half-Life 2");
  await page.goto(`backlog?game=${added!.id}`);
  await ready(page);
  const drawer = page.getByRole("dialog").first();
  await headerShown(page.locator("body"), "half-life-2");
  await expect(drawer.getByText("Genre: Action", { exact: true })).toBeVisible();
  await expect(drawer.getByText("Release date")).toBeVisible();
  await expect(drawer.getByRole("heading", { name: "More from Valve" })).toBeVisible(); // the developer, shared with Portal 2
  await expect(drawer.getByText("13h 00m").first()).toBeVisible();

  expect(seen.errors).toEqual([]);
  expect(seen.external).toEqual([]);
});

test("a pasted Steam link finds a listed game, and says when it can't", async ({ page, context }) => {
  const seen = watch(page, context);
  const dlg = await addDialog(page);
  const box = dlg.getByRole("combobox");
  await box.fill("https://store.steampowered.com/app/391540/Undertale/");
  await expect(dlg.getByRole("option")).toHaveCount(1);
  await expect(dlg.getByRole("option")).toContainText("Undertale");
  await box.fill("https://store.steampowered.com/app/999999999/");
  await expect(dlg.getByText(/The demo only reads Steam links to the \d+ games it knows/)).toBeVisible();
  expect(seen.errors).toEqual([]);
  expect(seen.external).toEqual([]);
});

test("a game the demo doesn't know is added by hand, as typed", async ({ page, context }) => {
  const seen = watch(page, context);
  const dlg = await addDialog(page);
  await dlg.getByRole("combobox").fill("Zyzzy Quest");
  await expect(dlg.getByText('No matches for "Zyzzy Quest"')).toBeVisible();
  await expect(dlg.getByText(/This demo knows \d+ well-known games/)).toBeVisible();
  await dlg.locator(".gp-out").getByRole("button", { name: "Enter details by hand" }).click();
  await dlg.getByLabel("Title").fill("Zyzzy Quest");
  await dlg.getByRole("button", { name: "Add game" }).click();
  await expect(page.locator(".toast", { hasText: "Zyzzy Quest added" })).toBeVisible();
  expect(await gamesNamed(page, "Zyzzy Quest")).toMatchObject([{ developers: null, releaseDate: null, artVersion: 0 }]);
  expect(seen.errors).toEqual([]);
  expect(seen.external).toEqual([]);
});

test("on a phone the titles to try fit, and picking one adds a filled-in game", async ({ page, context }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const seen = watch(page, context);
  await page.goto("backlog?add=1");
  const dlg = page.getByRole("dialog", { name: "Add game" });
  await expect(dlg).toBeVisible({ timeout: 60_000 });
  await started(page);
  const tries = dlg.getByRole("group", { name: "Titles to try" });
  for (const b of await tries.getByRole("button").all()) await expect(b).toBeInViewport({ ratio: 1 });
  await tries.getByRole("button", { name: "A Short Hike" }).click();
  await headerShown(dlg.getByRole("option").first(), "a-short-hike");
  await dlg.getByRole("option").first().click();
  await dlg.getByRole("button", { name: "Add game" }).click();
  await expect(page.locator(".toast", { hasText: "A Short Hike added" })).toBeVisible();
  expect(await gamesNamed(page, "A Short Hike")).toMatchObject([{ developers: expect.any(Array), hltbMainMin: 90 }]);
  expect(seen.errors).toEqual([]);
  expect(seen.external).toEqual([]);
});

test("Download backup saves a file; a download that needs a server says so", async ({ page, context }) => {
  const seen = watch(page, context);
  await page.goto("settings#backup");
  await ready(page);
  const [download] = await Promise.all([page.waitForEvent("download"), page.locator("#backup").getByRole("link", { name: "Download backup" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^game-tracker-backup-\d{4}-\d\d-\d\d\.json$/);
  const backup = JSON.parse(readFileSync(await download.path(), "utf8")) as { games: unknown[] };
  expect(backup.games.length).toBeGreaterThan(40);
  await page.goto("settings#import");
  await page.getByRole("link", { name: "Download Excel template" }).click();
  await expect(page.getByText("Not available in the demo.")).toBeVisible();
  expect(seen.external).toEqual([]);
});

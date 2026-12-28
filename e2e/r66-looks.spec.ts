/**
 * Round 66, the simpler looks: what each look starts with, one fact once, every panel that left a default still under
 * Add chart, dashboards saved before it, Handheld's one screen with tabs, the Now playing header on a phone,
 * Lamplight's rows and the Handheld shelf. Makes its own games through the API and deletes them afterwards, and puts
 * the goals back. Needs AUTH_MODE=none.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

const HEADERS = { "x-gt-client": "1" };
const STAMP = Date.now() % 100_000;
const KEY = "gt.dashboard.layout";
const LOOKS = ["classic", "midnight", "lamplight", "handheld"] as const;
type Look = (typeof LOOKS)[number];
const NEW_LOOKS = ["midnight", "lamplight", "handheld"] as const;

/** What a dashboard starts with, in order. */
const DEFAULTS: Record<Look, string[]> = {
  classic: ["hero", "nowplaying", "suggestions", "upnext", "recent", "stats", "comingsoon"],
  midnight: ["hero", "leftoff", "suggestions", "rhythm", "upnext", "recent", "comingsoon", "stats"],
  lamplight: ["hero", "leftoff", "suggestions", "goal", "picks", "recent", "stats"],
  handheld: ["hero", "leftoff", "suggestions", "stats", "upnext", "recent", "comingsoon"],
};

/** What it started with before the round: a dashboard saved then keeps these. */
const BEFORE: Record<Look, string[]> = {
  classic: DEFAULTS.classic,
  midnight: ["hero", "leftoff", "suggestions", "kpis", "goal", "rhythm", "achievements", "deal", "recent", "stats", "comingsoon"],
  lamplight: ["hero", "leftoff", "suggestions", "goal", "sessions", "picks", "latest", "recent"],
  handheld: ["hero", "leftoff", "suggestions", "goal", "sessions", "rhythm", "upnext", "recent", "kpis", "comingsoon"],
};
/** The choices a layout saved then had stored. */
const CHOSE: Record<Look, Record<string, boolean>> = {
  classic: {},
  midnight: { leftoff: true, rhythm: true, kpis: true, achievements: true, deal: true, goal: true, nowplaying: false, upnext: false },
  lamplight: { leftoff: true, goal: true, sessions: true, nowplaying: false, upnext: false, stats: false, comingsoon: false },
  handheld: { leftoff: true, rhythm: true, kpis: true, goal: true, sessions: true, nowplaying: false, stats: false },
};

/** Left a default in this round (or, the sentence, was part of one): each is one press away. */
const REMOVED: Record<(typeof NEW_LOOKS)[number], [id: string, title: string][]> = {
  midnight: [["headline", "In one sentence"], ["kpis", "Key numbers"], ["goal", "Yearly goal"], ["achievements", "Achievements and up next"], ["deal", "Wishlist deal"]],
  lamplight: [["sessions", "Play sessions"], ["latest", "Recent sessions"]],
  handheld: [["goal", "Yearly goal"], ["sessions", "Play sessions"], ["rhythm", "Play rhythm"], ["kpis", "Key numbers"]],
};

let made: number[] = [];
let count = 0;
let goalsBefore: { yearlyGoal: number; goals?: { weekHours?: number | null } } | null = null;

/** A game of this spec's own; `minutes` starts it and logs that much today. */
async function game(page: Page, name: string, minutes?: number) {
  const title = `${name} ${STAMP}-${++count}`;
  const res = await page.request.post("api/games", { headers: HEADERS, data: { title } });
  expect(res.ok(), `add: ${res.status()}`).toBeTruthy();
  const id = (await res.json()).result.id as number;
  made.push(id);
  if (minutes !== undefined) {
    const started = await page.request.post(`api/games/${id}/start`, { headers: HEADERS, data: { target: "Main" } });
    expect(started.ok()).toBeTruthy();
    const run = (await started.json()).result.playthrough.id as number;
    if (minutes) expect((await page.request.post(`api/playthroughs/${run}/sessions`, { headers: HEADERS, data: { minutes } })).ok()).toBeTruthy();
  }
  return { id, title };
}

test.afterEach(async ({ page }) => {
  for (const id of made.splice(0)) await page.request.delete(`api/games/${id}`, { headers: HEADERS });
  if (goalsBefore) await page.request.put("api/settings", { headers: HEADERS, data: { yearlyGoal: goalsBefore.yearlyGoal, goals: { weekHours: goalsBefore.goals?.weekHours ?? null } } });
  goalsBefore = null;
});

/** Set the look and, once, what this browser has stored; a layout of null means none saved. */
async function setup(page: Page, look: Look, layout: object | null = null, store: Record<string, string> = {}) {
  await page.addInitScript(
    ([style, key, value, more]) => {
      if (sessionStorage.getItem("r66")) return;
      sessionStorage.setItem("r66", "1");
      localStorage.setItem("gt-style", style as string);
      if (value === null) localStorage.removeItem(key as string);
      else localStorage.setItem(key as string, value as string);
      for (const [k, v] of Object.entries(more as Record<string, string>)) localStorage.setItem(k, v);
    },
    [look, look === "classic" ? KEY : `${KEY}.${look}`, layout === null ? null : JSON.stringify(layout), store] as const,
  );
}

async function open(page: Page) {
  await page.goto("./");
  await expect(page.getByRole("button", { name: /Pick for tonight/ }).first()).toBeVisible();
  await expect(page.locator(".lower-sk")).toHaveCount(0);
}

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const edit = (page: Page) => page.getByRole("button", { name: "Edit dashboard" }).click();
const done = (page: Page) => page.getByRole("button", { name: "Done" }).click();
/** The panels on the page, in order: only Edit dashboard marks them. */
const panels = (page: Page) => page.locator(".home [id^='dp-']").evaluateAll((els) => els.map((e) => e.id.slice(3)));
const add = async (page: Page, title: string) => {
  await page.getByRole("button", { name: "Add chart" }).click();
  await page.getByRole("menuitem", { name: title, exact: true }).click();
};

async function box(of: Locator) {
  const b = await of.boundingBox();
  expect(b).not.toBeNull();
  return b!;
}
const overlap = (a: { x: number; y: number; width: number; height: number }, b: typeof a) => a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;

for (const look of LOOKS) {
  test(`${look}: a new dashboard starts with its own panels`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await setup(page, look);
    await game(page, "Zz e2e Default", 60);
    await open(page);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await edit(page);
    await expect.poll(() => panels(page)).toEqual(DEFAULTS[look]);
  });

  test(`${look}: a dashboard saved before keeps its panels, order and sizes`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const saved = { v: 2, order: BEFORE[look], vis: CHOSE[look], size: { recent: "w" } };
    await setup(page, look, saved);
    await game(page, "Zz e2e Saved", 60);
    await open(page);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await edit(page);
    // Midnight's hero used to carry the sentence, so it follows the hero.
    await expect.poll(() => panels(page)).toEqual(look === "midnight" ? ["hero", "headline", ...BEFORE[look].slice(1)] : BEFORE[look]);
    await expect(page.locator("#dp-recent").getByRole("button", { name: /^Make Recently finished wide$/ })).toHaveAttribute("aria-pressed", "true");
  });
}

test("Midnight's sentence is added to a saved dashboard once: taken off, it stays off", async ({ page }) => {
  await setup(page, "midnight", { v: 2, order: BEFORE.midnight, vis: CHOSE.midnight, size: {} });
  await game(page, "Zz e2e Sentence", 60);
  await open(page);
  await expect(page.locator(".mh-say")).toHaveCount(1);
  await edit(page);
  await page.getByRole("button", { name: "Hide In one sentence" }).click();
  await done(page);
  await expect(page.locator(".mh-say")).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".mh .mh-card")).toBeVisible();
  await expect(page.locator(".mh-say")).toHaveCount(0);
});

for (const look of NEW_LOOKS) {
  test(`${look}: hours this week, the year's goal and up next are each said in one place`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    goalsBefore = await (await page.request.get("api/settings")).json();
    expect((await page.request.put("api/settings", { headers: HEADERS, data: { yearlyGoal: 40, goals: { weekHours: 8 } } })).ok()).toBeTruthy();
    await setup(page, look);
    await game(page, "Zz e2e Once", 90);
    await game(page, "Zz e2e Waiting");
    await open(page);
    const home = page.locator(".home");
    await expect(home.getByRole("heading", { name: "Recently finished" }).or(home.getByRole("heading", { name: "Just finished" }))).toHaveCount(1);
    await expect(page.locator(".week-line")).toHaveCount(0);
    await expect(home.getByRole("heading", { name: "Up next", exact: true })).toHaveCount(look === "lamplight" ? 0 : 1);
    await expect(home.getByRole("heading", { name: /^\d{4} goal$/ })).toHaveCount(0);
    if (look === "midnight") {
      await expect(page.locator(".mh-say")).toHaveCount(0);
      await expect(home.getByRole("heading", { name: "This week" })).toHaveCount(1);
      await expect(page.locator(".dh-goal")).toHaveCount(1);
    } else if (look === "lamplight") {
      await expect(page.locator(".ll-verdict")).toHaveCount(1);
      await expect(page.locator(".ll-c-goal")).toContainText("Hours this week");
      await expect(page.locator(".ll-verdict")).not.toContainText("this week");
      await expect(page.locator(".dh-goal")).toHaveCount(0);
    } else {
      await expect(page.locator(".hh-sentence")).toContainText("this week");
      await expect(page.locator(".dh-goal")).toHaveCount(0);
    }
  });

  test(`${look}: every panel that left the default is under Add chart and draws when added`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await setup(page, look);
    await game(page, "Zz e2e Added", 90);
    await open(page);
    await edit(page);
    for (const [id, title] of REMOVED[look]) {
      await add(page, title);
      await expect(page.locator(`#dp-${id}`), id).toBeAttached();
      // The deal card says nothing while nothing on the wishlist is on sale.
      if (id !== "deal") await expect.poll(async () => (await page.locator(`#dp-${id} > :not(.dp-bar)`).first().boundingBox())?.height ?? 0, { message: id }).toBeGreaterThan(30);
    }
    if (look === "handheld") {
      // Each of these has a panel of its own now: the screen keeps its other tabs.
      await expect(page.getByRole("tablist", { name: "Stats" }).getByRole("tab")).toHaveText(["Time played", "Finished", "Backlog", "Genres", "Timeline"]);
      await expect(page.locator(".hh-con-view")).not.toBeEmpty();
    }
    await done(page);
    await page.reload();
    await expect(page.locator(".lower-sk")).toHaveCount(0);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await edit(page);
    await expect.poll(async () => (await panels(page)).length).toBe(DEFAULTS[look].length + REMOVED[look].length);
  });
}

test("Handheld's screen changes tab by mouse, by L and R and by keyboard, and remembers it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await setup(page, "handheld");
  await game(page, "Zz e2e Screen", 60);
  await open(page);
  const tabs = page.getByRole("tablist", { name: "Stats" });
  const tab = (name: string) => tabs.getByRole("tab", { name, exact: true });
  const panel = page.getByRole("tabpanel");
  const chosen = async (name: string) => {
    await expect(tab(name)).toHaveAttribute("aria-selected", "true");
    await expect(tabs.getByRole("tab", { selected: true })).toHaveCount(1);
    await expect(panel).toHaveAttribute("aria-labelledby", (await tab(name).getAttribute("id"))!);
  };
  await expect(tabs.getByRole("tab")).toHaveText(["Last 7 days", "Goals", "12 weeks", "All told", "Time played", "Finished", "Backlog", "Genres", "Timeline"]);
  await chosen("Last 7 days");
  await tab("12 weeks").click();
  await chosen("12 weeks");
  await page.getByRole("button", { name: "Next screen" }).click();
  await chosen("All told");
  await page.getByRole("button", { name: "Previous screen" }).click();
  await page.getByRole("button", { name: "Previous screen" }).click();
  await chosen("Goals");
  await tab("Goals").focus();
  await page.keyboard.press("ArrowRight");
  await chosen("12 weeks");
  await expect(tab("12 weeks")).toBeFocused();
  await expect(tab("12 weeks")).not.toHaveCSS("outline-style", "none");
  await page.keyboard.press("End");
  await chosen("Timeline");
  await page.keyboard.press("ArrowRight");
  await chosen("Last 7 days");
  await page.keyboard.press("ArrowLeft");
  await chosen("Timeline");
  await page.keyboard.press("Home");
  await chosen("Last 7 days");
  // L and R are reached with Tab and pressed like any button.
  await page.getByRole("button", { name: "Next screen" }).focus();
  await page.keyboard.press("Enter");
  await chosen("Goals");
  await page.reload();
  await chosen("Goals");
});

for (const look of LOOKS) {
  test(`${look}: on a phone, View, Add game and Pick for tonight share one row`, async ({ page }) => {
    await setup(page, look, null, { "gt.playing.view": "list", "gt.playing.screens": "0" });
    await game(page, "Zz e2e Phone", 60);
    await game(page, "Zz e2e Phone two", 30);
    const view = page.getByRole("button", { name: "View", exact: true });
    const addGame = page.getByRole("button", { name: "Add game", exact: true });
    const pick = page.getByRole("button", { name: "Pick for tonight" });
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("./playing");
      await expect(view).toBeVisible();
      const boxes = [await box(view), await box(addGame), await box(pick)];
      for (const b of boxes) {
        expect(b.height, `${width}`).toBeGreaterThanOrEqual(44);
        expect(Math.abs(b.y - boxes[0]!.y), `${width}`).toBeLessThan(4);
        expect(b.x + b.width, `${width}`).toBeLessThanOrEqual(width);
      }
      expect(overlap(boxes[0]!, boxes[1]!) || overlap(boxes[1]!, boxes[2]!), `${width}`).toBeFalsy();
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    }
    // While selecting, the way out has a row of its own, under the three.
    await view.click();
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const out = await box(page.locator("main").getByRole("button", { name: "Done selecting" }));
    expect(out.y).toBeGreaterThanOrEqual((await box(pick)).y + 44);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
}

test("Lamplight's rows keep their words off the pictures", async ({ page }) => {
  await setup(page, "lamplight", null, { "gt.playing.view": "list", "gt.playing.screens": "0" });
  for (const name of ["Zz e2e Row", "Zz e2e A much longer row title that has to wrap onto a second line of its own", "Zz e2e Row three"]) await game(page, name, 45);
  for (const width of [1440, 1024, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("./playing");
    // The big card takes one game out of the rows, so it has to be there before they are counted.
    await expect(page.locator(".hero-title").first()).toBeVisible();
    const rows = page.locator(".pl-list .pl-head");
    await expect(rows.first()).toBeVisible();
    for (const row of await rows.all()) {
      const art = await box(row.locator(".pl-page-art"));
      for (const words of await row.locator(".pl-title, .pl-meta, .pl-line, .pl-left").all()) {
        if (await words.isVisible()) expect(overlap(art, await box(words)), `${width}: ${await words.innerText()}`).toBeFalsy();
      }
    }
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  }
});

test("the Handheld Backlog shelf starts high on a small laptop screen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await setup(page, "handheld");
  await game(page, "Zz e2e Shelved");
  await page.goto("./backlog");
  const shelf = page.locator(".hh-shelf").first();
  await expect(shelf).toBeVisible();
  expect((await box(shelf)).y).toBeLessThan(480);
  const pick = await box(page.getByRole("button", { name: "Pick for me" }));
  expect(Math.abs(pick.y - (await box(page.locator("main").getByRole("button", { name: "Add game" }))).y)).toBeLessThan(4);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
});

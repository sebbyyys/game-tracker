/**
 * Round 65, the simpler dashboard: the new default, one Stats card with tabs, "Also playing" with none, one and five
 * games on the go, dashboards saved before the change, and every panel still addable in every look. Makes its own games
 * through the API and deletes them afterwards. Needs AUTH_MODE=none.
 */
import { expect, test, type Page } from "@playwright/test";

const HEADERS = { "x-gt-client": "1" };
const STAMP = Date.now() % 100_000;
const KEY = "gt.dashboard.layout";
const LOOKS = ["classic", "midnight", "lamplight", "handheld"] as const;
const ALL = "hero leftoff suggestions onthisday nowplaying continue rhythm kpis achievements deal goal finished backlog sessions picks latest heatmap upnext recent stats breakdown backlogage genres releaseage scores platform facts hoursweek habits spending people startedfinished scorespread backlogtime platformsplayed timeline timeToFinish comingsoon".split(" ");
/** Lamplight has two panels of its own. */
const panelsOf = (look: string) => ALL.filter((id) => look === "lamplight" || (id !== "picks" && id !== "latest"));

let made: { id: number; title: string }[] = [];
let count = 0;

async function game(page: Page, name: string, started: boolean) {
  const title = `${name} ${STAMP}-${++count}`;
  const res = await page.request.post("api/games", { headers: HEADERS, data: { title } });
  expect(res.ok(), `add: ${res.status()}`).toBeTruthy();
  const id = (await res.json()).result.id as number;
  made.push({ id, title });
  if (started) expect((await page.request.post(`api/games/${id}/start`, { headers: HEADERS, data: { target: "Main" } })).ok()).toBeTruthy();
  return { id, title };
}

test.afterEach(async ({ page }) => {
  for (const g of made.splice(0)) await page.request.delete(`api/games/${g.id}`, { headers: HEADERS });
});

/** Set the look and, once, a saved layout; `null` clears it. */
async function setup(page: Page, look: (typeof LOOKS)[number] = "classic", layout: object | null = null) {
  await page.addInitScript(
    ([style, key, value]) => {
      if (sessionStorage.getItem("r65")) return;
      sessionStorage.setItem("r65", "1");
      localStorage.setItem("gt-style", style!);
      if (value === null) localStorage.removeItem(key!);
      else localStorage.setItem(key!, value);
    },
    [look, look === "classic" ? KEY : `${KEY}.${look}`, layout === null ? null : JSON.stringify(layout)] as const,
  );
}

async function open(page: Page) {
  await page.goto("./");
  await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  await expect(page.locator(".lower-sk")).toHaveCount(0);
}

/** Answer the games-on-the-go request with only these of the games made here, in this order. */
const onTheGo = (page: Page, ids: () => number[]) =>
  page.route(
    (u) => u.pathname.endsWith("/api/views/playing"),
    async (route) => {
      const res = await route.fetch();
      const body = (await res.json()) as { rows: { game: { id: number } }[] };
      await route.fulfill({ response: res, json: { ...body, rows: ids().flatMap((id) => body.rows.filter((r) => r.game.id === id)) } });
    },
  );

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const heading = (page: Page, name: string) => page.locator(".home").getByRole("heading", { name, exact: true });

test("the new default is short, with Up next beside Recently finished and the charts in one card", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await setup(page);
  await open(page);
  for (const name of ["This week", "Up next", "Recently finished", "Stats"]) await expect(heading(page, name)).toBeVisible();
  for (const name of ["Quick facts", "Scores", "Finished by platform", "Backlog breakdown", "Play timeline", "Genres"]) await expect(heading(page, name)).toHaveCount(0);
  const next = (await heading(page, "Up next").boundingBox())!;
  const done = (await heading(page, "Recently finished").boundingBox())!;
  expect(Math.abs(next.y - done.y)).toBeLessThan(8);
  expect(done.x).toBeGreaterThan(next.x + 200);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
});

test("Up next is a short list with a reason and a start button, and the full table is one press away", async ({ page }) => {
  await setup(page);
  await game(page, "Zz r65 Waiting", false);
  await open(page);
  const card = page.locator(".dl-pn", { has: page.getByRole("heading", { name: "Up next" }) });
  const rows = card.locator(".dl-rows li");
  await expect(rows.first()).toBeVisible();
  expect(await rows.count()).toBeLessThanOrEqual(4);
  await rows.first().getByRole("button", { name: /^Start playing / }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await card.getByRole("button", { name: "Table" }).click();
  await expect(card.getByRole("columnheader", { name: "Weeks" })).toBeVisible();
  await page.reload();
  await expect(card.getByRole("columnheader", { name: "Weeks" })).toBeVisible();
  await card.getByRole("button", { name: "List" }).click();
  await expect(rows.first()).toBeVisible();
});

test("the Stats tabs work from the keyboard and the chosen one is remembered", async ({ page }) => {
  await setup(page);
  await open(page);
  const tabs = page.getByRole("tablist", { name: "Stats" });
  const tab = (name: string) => tabs.getByRole("tab", { name });
  await expect(tab("Time played")).toHaveAttribute("aria-selected", "true");
  await tab("Time played").focus();
  await page.keyboard.press("ArrowRight");
  await expect(tab("Finished")).toBeFocused();
  await expect(tab("Finished")).toHaveAttribute("aria-selected", "true");
  const panel = page.getByRole("tabpanel");
  await expect(panel.getByRole("heading", { name: "Finished by platform" })).toBeVisible();
  await expect(panel.getByRole("heading", { name: "Scores" })).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(panel.getByRole("heading", { name: "Backlog breakdown" })).toBeVisible();
  await page.keyboard.press("End");
  await expect(panel.getByRole("heading", { name: "Play timeline" })).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(panel.getByRole("heading", { name: "Genres" })).toBeVisible();
  await page.reload();
  await expect(tab("Genres")).toHaveAttribute("aria-selected", "true");
});

test("Also playing has the other games on the go: none, one and five", async ({ page }) => {
  await setup(page);
  const games = [];
  for (let i = 0; i < 5; i++) games.push(await game(page, "Zz r65 Going", true));
  let ids: number[] = [];
  await onTheGo(page, () => ids);
  const tiles = page.locator(".pband .pr");

  await open(page);
  await expect(heading(page, "Stats")).toBeVisible();
  await expect(page.locator(".pband")).toHaveCount(0);

  ids = [games[0]!.id];
  await open(page);
  await expect(page.locator("section.dh .dh-title")).toHaveText(games[0]!.title);
  await expect(page.locator(".pband")).toHaveCount(0);

  ids = games.map((g) => g.id);
  await open(page);
  await expect(heading(page, "Also playing")).toBeVisible();
  await expect(tiles).toHaveCount(4);
  const hero = await page.locator("section.dh .dh-title").innerText();
  await expect(tiles.filter({ hasText: hero })).toHaveCount(0);

  // A tile opens its game, and keeps its menu (focus comes back to it).
  const first = tiles.first();
  const title = (await first.locator(".pr-title").innerText()).trim();
  const menu = first.getByRole("button", { name: `More actions for ${title}` });
  await menu.click();
  await expect(page.getByRole("menuitem", { name: "Mark complete" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await first.getByRole("button", { name: title, exact: true }).click();
  await expect(page).toHaveURL(/game=\d+/);
});

test("a dashboard arranged before the update stays as it was", async ({ page }) => {
  // As an older version wrote it: no version, Quick facts hidden, the play calendar added.
  const old = { order: ["hero", "upnext", "recent", "breakdown", "facts", "heatmap"], vis: { facts: false, heatmap: true }, size: {} };
  await setup(page, "classic", old);
  await open(page);
  // (Play sessions is kept too, but draws nothing until some time is logged.)
  for (const name of ["Play calendar", "Backlog breakdown", "Scores", "Finished by platform", "Play timeline", "Up next", "Recently finished"]) await expect(heading(page, name)).toBeVisible();
  await expect(heading(page, "Quick facts")).toHaveCount(0);
  await expect(heading(page, "Stats")).toHaveCount(0);
  expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe(JSON.stringify(old));
  await page.getByRole("button", { name: "Edit dashboard" }).click();
  await page.getByRole("button", { name: "Add chart" }).click();
  await page.getByRole("menuitem", { name: "Stats", exact: true }).click();
  await expect(page.getByRole("tablist", { name: "Stats" })).toBeVisible();
  // Reset gives the new default.
  await page.getByRole("button", { name: "Reset to default" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(heading(page, "Play calendar")).toHaveCount(0);
  await expect(heading(page, "Scores")).toHaveCount(0);
  await expect(heading(page, "Stats")).toBeVisible();
});

for (const look of LOOKS) {
  test(`${look}: Stats can be added or is there, and every panel fits when added`, async ({ page }) => {
    await setup(page, look, { v: 2, order: [], vis: Object.fromEntries(panelsOf(look).map((id) => [id, true])), size: {} });
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page);
      await expect(page.getByRole("tablist", { name: "Stats" })).toBeAttached();
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page);
    await page.getByRole("button", { name: "Edit dashboard" }).click();
    for (const id of panelsOf(look)) await expect(page.locator(`#dp-${id}`), id).toBeAttached();
    await page.getByRole("button", { name: "Add chart" }).click();
    await expect(page.getByText("Every chart is already on the dashboard.")).toBeVisible();
  });
}

test("on a phone the quieter header actions are named in a More menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page);
  await open(page);
  const more = page.getByRole("button", { name: "More dashboard actions" });
  expect((await more.boundingBox())!.height).toBeGreaterThanOrEqual(32);
  await more.click();
  const menu = page.getByRole("menu", { name: "Dashboard actions" });
  await expect(menu.getByRole("menuitem", { name: /in games$/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();
  await more.click();
  await menu.getByRole("menuitem", { name: "Edit dashboard" }).click();
  await expect(page.getByRole("region", { name: "Edit dashboard" })).toBeVisible();
  await page.getByRole("button", { name: "Done" }).click();
  expect(await sideways(page)).toBeLessThanOrEqual(0);
});

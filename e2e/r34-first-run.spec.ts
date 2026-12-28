/**
 * A new install's first day: the Get started card, clearing the example games, and the empty pages.
 * `/api/setup` and the empty lists are answered by the test, so it runs on any instance; the games it clears are made
 * here and removed again. Needs AUTH_MODE=none.
 */
import { expect, test, type Page } from "@playwright/test";

const H = { "x-gt-client": "e2e" };
const STAMP = Date.now() % 100_000;
const LOOKS = ["classic", "midnight", "lamplight", "handheld"] as const;
type Look = (typeof LOOKS)[number];

type Step = "games" | "steam" | "goal" | "examples";
interface Setup {
  hidden: boolean;
  steps: { id: Step; done: boolean; optional: boolean }[];
  examples: { id: number; title: string; changed: boolean }[];
  exampleLookupIds: number[];
}

const setupWith = (done: Step[] = [], extra: Partial<Setup> = {}): Setup => ({
  hidden: false,
  steps: (["games", "steam", "goal", "examples"] as const)
    .filter((id) => id !== "examples" || extra.examples?.length)
    .map((id) => ({ id, done: done.includes(id), optional: id === "steam" })),
  examples: [],
  exampleLookupIds: [],
  ...extra,
});

/** Answers `/api/setup` with `setup`, and keeps what the page asks it to change. */
async function mockSetup(page: Page, setup: Setup | null) {
  const changes: { hidden?: boolean; keep?: number[] }[] = [];
  let state = setup;
  await page.route("**/api/setup", async (route) => {
    if (route.request().method() === "PATCH") {
      const change = route.request().postDataJSON() as { hidden?: boolean; keep?: number[] };
      changes.push(change);
      if (state && change.hidden) state = { ...state, hidden: true };
      if (state && change.keep) state = { ...state, examples: [], steps: state.steps.filter((s) => s.id !== "examples") };
    }
    await route.fulfill({ json: { setup: state } });
  });
  return changes;
}

/** A tracker with nothing in it, as far as the lists and counts go. */
async function emptyLists(page: Page) {
  const today = new Date().toLocaleDateString("sv");
  await page.route("**/api/counts", (r) => r.fulfill({ json: { backlog: 0, playing: 0, completed: 0, lookupPending: 0, wishlist: 0 } }));
  for (const view of ["backlog", "playing", "completed"]) await page.route(`**/api/views/${view}`, (r) => r.fulfill({ json: { today, rows: [] } }));
  await page.route("**/api/wishlist", (r) => r.fulfill({ json: { items: [] } }));
}

const look = (page: Page, style: Look) =>
  page.addInitScript((s) => {
    localStorage.setItem("gt-style", s);
    localStorage.setItem("gt-theme", "dark");
  }, style);

const card = (page: Page) => page.getByRole("region", { name: /^(Get started|You're set up)$/ });

test("the card lists the steps, leads to the right places, and Hide this removes it for good", async ({ page }) => {
  await look(page, "classic");
  const changes = await mockSetup(page, setupWith());
  const saved: Record<string, unknown>[] = [];
  // Saving the goal is answered here, so the instance's settings stay as they were.
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    saved.push(route.request().postDataJSON());
    const settings = await (await page.request.get("api/settings")).json();
    await route.fulfill({ json: { result: settings, activityId: 1 } });
  });
  await page.goto("./");
  await expect(card(page)).toContainText("Add your games");
  await expect(card(page)).toContainText("Connect Steam (optional)");
  await expect(card(page).getByRole("listitem")).toHaveCount(3);
  await expect(card(page).getByRole("link", { name: "Import a list" })).toHaveAttribute("href", /\/settings#import$/);
  await expect(card(page).getByRole("link", { name: "Set up Steam" })).toHaveAttribute("href", /\/settings#steam$/);

  await card(page).getByRole("button", { name: "Add a game" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();

  // Keeping the goal it already has still counts as setting it: Save goal sends it unchanged.
  await card(page).getByRole("button", { name: "Set goal" }).click();
  const year = page.getByRole("spinbutton", { name: /goal \(games finished\)/ });
  const current = Number(await year.inputValue());
  await page.getByRole("button", { name: "Save goal" }).click();
  await expect.poll(() => saved).toEqual([{ yearlyGoal: current }]);
  await expect(year).toBeHidden();

  await card(page).getByRole("button", { name: "Hide this" }).click();
  await expect(card(page)).toHaveCount(0);
  expect(changes).toEqual([{ hidden: true }]);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  await expect(card(page)).toHaveCount(0);
});

test("with every step that matters done it says so, and Close puts it away", async ({ page }) => {
  await look(page, "classic");
  const changes = await mockSetup(page, setupWith(["games", "goal"]));
  await page.goto("./");
  await expect(card(page)).toContainText("You're set up");
  await expect(card(page)).toContainText("You can connect Steam in Settings");
  await card(page).getByRole("button", { name: "Close" }).click();
  await expect(card(page)).toHaveCount(0);
  expect(changes).toEqual([{ hidden: true }]);
});

test("an install that was there before has no card", async ({ page }) => {
  await look(page, "classic");
  await mockSetup(page, null);
  const asked = page.waitForResponse("**/api/setup");
  await page.goto("./");
  await asked;
  await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  await expect(card(page)).toHaveCount(0);
});

test("clearing the examples trashes the ticked ones, keeps the changed one, and Undo brings them back", async ({ page }) => {
  const made: number[] = [];
  const add = async (title: string) => {
    const res = await page.request.post("api/games", { headers: H, data: { title } });
    expect(res.ok()).toBe(true);
    const id = (await res.json()).result.id as number;
    made.push(id);
    return { id, title };
  };
  let lookupId = 0;
  try {
    const plain = await add(`Zz e2e example plain ${STAMP}`);
    const changed = await add(`Zz e2e example changed ${STAMP}`);
    const res = await page.request.post("api/lookup", { headers: H, data: { name: `Zz e2e example lookup ${STAMP}` } });
    expect(res.ok()).toBe(true);
    lookupId = (await res.json()).result.id as number;

    await look(page, "classic");
    const examples = [
      { ...plain, changed: false },
      { ...changed, changed: true },
    ];
    const changes = await mockSetup(page, setupWith([], { examples, exampleLookupIds: [lookupId] }));
    await page.goto("./");
    await card(page).getByRole("button", { name: "Clear examples" }).click();
    const dialog = page.getByRole("dialog", { name: "Clear the example games?" });
    await expect(dialog.getByRole("checkbox", { name: plain.title })).toBeChecked();
    await expect(dialog.getByRole("checkbox", { name: changed.title })).not.toBeChecked();
    await expect(dialog).toContainText("You've changed this one");
    // Nothing ticked: the button offers to keep them all.
    await dialog.getByRole("checkbox", { name: plain.title }).uncheck();
    await expect(dialog.getByRole("button", { name: "Keep them all" })).toBeVisible();
    await dialog.getByRole("checkbox", { name: plain.title }).check();
    await dialog.getByRole("button", { name: "Remove 1 game" }).click();
    await expect(page.getByText("Removed 1 example game.")).toBeVisible();
    await expect(dialog).toBeHidden();
    expect(changes).toEqual([{ keep: [changed.id] }]);

    const status = async (id: number) => (await page.request.get(`api/games/${id}`)).status();
    const lookups = async () => ((await (await page.request.get("api/lookup")).json()) as { id: number }[]).some((l) => l.id === lookupId);
    expect(await status(plain.id)).toBe(404);
    expect(await status(changed.id)).toBe(200);
    expect(await lookups()).toBe(false);

    await page.getByRole("button", { name: "Undo" }).click();
    await expect.poll(() => status(plain.id)).toBe(200);
    await expect.poll(lookups).toBe(true);
  } finally {
    for (const id of made) await page.request.delete(`api/games/${id}`, { headers: H });
    if (lookupId) await page.request.delete(`api/lookup/${lookupId}`, { headers: H });
  }
});

for (const style of LOOKS)
  test(`${style}: nothing on the go is said once, with Add a game when the backlog is empty`, async ({ page }) => {
    await look(page, style);
    await mockSetup(page, null);
    await emptyLists(page);
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 860 });
      await page.goto("./");
      const said = page.locator("main").getByText(/Nothing on the go|Nothing is in the slot/);
      await expect(said).toHaveCount(1);
      await expect(page.locator("main").getByRole("button", { name: /^Add a game\.?$/ })).toBeVisible();
      await expect(page.locator("main").getByRole("link", { name: /backlog\.?$|Open the backlog/i }).filter({ hasText: /Pick something|Open the backlog/ })).toHaveCount(0);
    }
    // On a phone the empty card is as tall as its words, not a blank slab.
    const hero = page.locator(".dh-empty, .mh-none, .ll-hero.idle, .hh-now.hh-empty").first();
    expect((await hero.boundingBox())!.height).toBeLessThan(200);
  });

test("empty pages give a next step and drop the controls that have nothing to work on", async ({ page }) => {
  await look(page, "classic");
  await mockSetup(page, null);
  await emptyLists(page);
  await page.route("**/api/sessions*", (r) => r.fulfill({ json: [] }));
  await page.route("**/api/calendar*", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), days: [], totalMin: 0, daysPlayed: 0 } });
  });
  await page.route("**/api/wrapped/*", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), empty: true } });
  });
  const main = page.locator("main");

  await page.goto("playing");
  await expect(main.getByRole("button", { name: "Add a game", exact: true })).toBeVisible();
  await expect(main.getByRole("link", { name: "Open the backlog" })).toHaveCount(0);

  for (const [path, search] of [["backlog", "Search backlog titles"], ["wishlist", /search/i]] as const) {
    await page.goto(path);
    await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(main.getByText(/Your (backlog|wishlist) is empty/)).toBeVisible();
    await expect(main.getByRole("searchbox", { name: search }).or(main.getByRole("combobox", { name: search }))).toBeVisible();
    await expect(main.getByRole("button", { name: "Add game" })).toBeVisible();
    await expect(main.getByRole("table")).toHaveCount(0);
    await expect(main.getByRole("checkbox")).toHaveCount(0);
    await expect(main.getByRole("group")).toHaveCount(0);
    await expect(main.getByRole("button", { name: /Columns|Export|Check prices|Views|Select/ })).toHaveCount(0);
  }

  await page.goto("completed");
  await main.getByRole("button", { name: "Add a finished game" }).click();
  await expect(page.getByRole("dialog")).toContainText(/finished|complet/i);
  await page.keyboard.press("Escape");

  await page.goto("wrapped");
  await expect(main.getByRole("button", { name: "Add a finished game" })).toBeVisible();

  await page.goto("calendar");
  await expect(main.getByText("Time you log or sync shows up here.")).toBeVisible();
  await expect(main.getByRole("grid").first()).toBeVisible();
});

test("no goal is called behind before the first game is ever finished", async ({ page }) => {
  await mockSetup(page, null);
  let finished = 0;
  await page.route("**/api/stats*", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.tiles.completedAllTime = { ...body.tiles.completedAllTime, value: finished, completions: finished, uniqueGames: finished };
    body.goal = { ...body.goal, goal: 40, done: 0, pct: 0, behind: 39, expectedByToday: 39 };
    body.statsYear = Number(body.today.slice(0, 4));
    body.extraGoals = [];
    await route.fulfill({ response, json: body });
  });
  const main = page.locator("main");
  for (const style of ["classic", "lamplight", "handheld"] as const) {
    finished = 0;
    await look(page, style);
    await page.goto("./");
    // Handheld keeps the goal on its screen's Goals tab (round 66); the tab is remembered over the reload.
    if (style === "handheld") await main.getByRole("tab", { name: "Goals" }).click();
    // Wait for the goal itself, so the check below isn't made before it is drawn.
    const goal = { classic: "of 40 finished", lamplight: "40 to go by 31 December.", handheld: "40 to go." }[style];
    await expect(main.getByText(goal).first()).toBeVisible();
    await expect(main.getByText(/behind the pace|Behind\./)).toHaveCount(0);
    finished = 3;
    await page.reload();
    await expect(main.getByText(style === "classic" ? "39 behind the pace for 40" : /Behind\./).first()).toBeVisible();
  }
});

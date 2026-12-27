/**
 * Round 27 fixes: keyboard shortcuts, bulk actions on Now playing and Completed, the calendar week card, search for
 * achievements and runs, and shelve/resume marks on the run timeline.
 * Each test makes its own games (unique titles) and everything it changed is undone afterwards through the activity log.
 */
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });
test.describe.configure({ mode: "serial" });

const H = { "x-gt-client": "1", "content-type": "application/json" };
const TAG = `R27 ${Date.now().toString(36)}`;
const iso = (daysAgo = 0) => new Date(Date.now() - daysAgo * 86_400_000).toLocaleDateString("sv");

let mark = 0;
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("gt-style", "classic"));
  await page.goto("./");
  await page.evaluate(() => localStorage.setItem("gt.playing.view", "list"));
  const status = await (await page.request.get("api/auth/status")).json();
  if (status.authMode === "password" && !status.signedIn) {
    test.skip(!process.env.E2E_PASSWORD, "Instance needs a password: set E2E_PASSWORD");
    await page.getByLabel("Username").fill(process.env.E2E_USERNAME ?? "admin");
    await page.getByLabel("Password").fill(process.env.E2E_PASSWORD!);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  }
  mark = await lastActivity(page);
});

test.afterEach(async ({ page }) => {
  // Undo everything this test changed, newest first.
  const log = (await (await page.request.get("api/activity?limit=100")).json()) as { items: { id: number; action: string; undoneAt: string | null; undoable: boolean }[] };
  for (const a of log.items.filter((x) => x.id > mark && !x.undoneAt && x.undoable)) await page.request.post(`api/activity/${a.id}/undo`, { headers: H });
});

async function lastActivity(page: Page) {
  const log = (await (await page.request.get("api/activity?limit=1")).json()) as { items: { id: number }[] };
  return log.items[0]?.id ?? 0;
}
async function post<T = any>(page: Page, path: string, json?: unknown): Promise<T> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const r = await page.request.post(path, { headers: H, data: json });
  expect(r.ok(), `${path}: ${await r.text()}`).toBe(true);
  return (await r.json()) as T;
}
const newGame = async (page: Page, name: string, status = "playing") => (await post<{ result: { id: number; title: string } }>(page, "api/games", { title: `${TAG} ${name}`, status })).result;
const detail = async (page: Page, id: number) => (await (await page.request.get(`api/games/${id}`)).json()) as { game: { status: string }; playthroughs: { id: number; active: boolean; result: string | null }[]; completions: { id: number; completedOn: string; score: number | null }[] };

/** Desktop: picking several games is in the header's View menu. */
async function selectGames(page: Page) {
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.getByRole("menuitem", { name: "Select several games" }).click();
}

// ── Keyboard shortcuts ──

test("g then a letter goes to a page, and ? lists the shortcuts", async ({ page }) => {
  await page.goto("./");
  await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  for (const [keys, path, heading] of [[["g", "p"], "/playing", "Now playing"], [["g", "b"], "/backlog", "Backlog"], [["g", "w"], "/wishlist", "Wishlist"], [["g", "c"], "/completed", "Completed"], [["g", "a"], "/achievements", "Achievements"], [["g", "s"], "/settings", "Settings"], [["g", "d"], "/", "Dashboard"]] as const) {
    await page.keyboard.press(keys[0]);
    await page.keyboard.press(keys[1]);
    await expect(page).toHaveURL((u) => u.pathname === path, { timeout: 5000 });
    await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
  }
  // A single g does nothing by itself, and a second key that isn't a page is ignored.
  await page.keyboard.press("g");
  await page.keyboard.press("x");
  await expect(page).toHaveURL((u) => u.pathname === "/");
  await page.keyboard.press("?");
  const dlg = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByText("Go to the Backlog")).toBeVisible();
  await expect(dlg.getByText("Add a game", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dlg).toBeHidden();
});

test("n opens Add game, / opens search, and typing in a field never triggers a shortcut", async ({ page }) => {
  await page.goto("./");
  await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  await page.keyboard.press("n");
  await expect(page.getByRole("heading", { name: /Add (a )?game/i }).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("/");
  const search = page.getByRole("combobox", { name: "Search" });
  await expect(search).toBeFocused();
  await page.keyboard.type("n l t g p");
  await expect(search).toHaveValue("n l t g p");
  await expect(page).toHaveURL((u) => u.pathname === "/");
  await page.keyboard.press("Escape");
  // Ctrl+K still toggles the palette, and Ctrl+N style combinations are left to the browser.
  await page.keyboard.press("Control+k");
  await expect(search).toBeVisible();
  await page.keyboard.press("Escape");
});

test("l logs time and t starts and stops the timer for the game on the go", async ({ page }) => {
  const g = await newGame(page, "Timer");
  // Make it the pinned game so it is the one the keys use whatever else is being played.
  await page.request.put("api/settings", { headers: H, data: { playing: { pinnedGameId: g.id } } });
  await page.goto("./");
  await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  await page.keyboard.press("l");
  const dlg = page.getByRole("dialog", { name: "Log time" });
  await expect(dlg).toBeVisible();
  await expect(dlg).toContainText(g.title);
  await page.keyboard.press("Escape");
  await expect(dlg).toBeHidden();

  await page.keyboard.press("t");
  await expect(page.getByText(`Timer started for ${g.title}.`)).toBeVisible();
  await expect(page.getByRole("button", { name: new RegExp(`^Stop the timer for ${g.title}`) }).first()).toBeVisible();
  await page.keyboard.press("t");
  await expect(page.getByText(/Timer stopped/)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Stop the timer for/ })).toHaveCount(0);
  await page.request.put("api/settings", { headers: H, data: { playing: { pinnedGameId: null } } });
});

// ── Bulk actions ──

test("Now playing: select games, shelve them, undo, then mark them complete with one date", async ({ page }) => {
  const [a, b, c] = [await newGame(page, "Bulk A"), await newGame(page, "Bulk B"), await newGame(page, "Bulk C")];
  await page.goto("playing");
  await expect(page.getByRole("heading", { name: "Now playing", level: 1 })).toBeVisible();
  await selectGames(page);
  const pick = (g: { id: number }) => page.locator(`.pl-item[data-game-id="${g.id}"] .pl-head`);
  await pick(a).click();
  await pick(b).click();
  const bar = page.getByRole("region", { name: "Edit selected games" });
  await expect(bar).toContainText("2 selected");
  await bar.getByRole("button", { name: "Shelve" }).click();
  await expect(page.getByText("Shelved 2 games.")).toBeVisible();
  expect((await detail(page, a.id)).game.status).toBe("backlog");
  expect((await detail(page, b.id)).game.status).toBe("backlog");
  expect((await detail(page, c.id)).game.status).toBe("playing");
  await expect(bar).toBeHidden();
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect.poll(async () => (await detail(page, a.id)).game.status).toBe("playing");
  await expect.poll(async () => (await detail(page, b.id)).game.status).toBe("playing");

  // Mark all three complete on one date.
  await selectGames(page);
  for (const g of [a, b, c]) await pick(g).click();
  await expect(bar).toContainText("3 selected");
  await bar.getByRole("button", { name: "Mark complete" }).click();
  const dlg = page.getByRole("dialog", { name: /Mark 3 games complete/ });
  await dlg.getByLabel("Finished on").fill(iso(1));
  await dlg.getByRole("button", { name: "Mark complete" }).click();
  await expect(page.getByText("Completed 3 games.")).toBeVisible();
  for (const g of [a, b, c]) {
    const d = await detail(page, g.id);
    expect(d.game.status).toBe("completed");
    expect(d.completions[0]!.completedOn).toBe(iso(1));
  }
});

test("Now playing: select mode works in the cards and two-pane layouts too, and drop ends the run", async ({ page }) => {
  const [a, b] = [await newGame(page, "Drop A"), await newGame(page, "Drop B")];
  await page.evaluate(() => localStorage.setItem("gt.playing.view", "panes"));
  await page.goto("playing");
  await selectGames(page);
  const item = page.locator(`.pp-item[data-game-id="${b.id}"]`);
  await item.click();
  await expect(item).toHaveAttribute("aria-pressed", "true");
  await item.click();
  await expect(item).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Done selecting" }).click();
  await page.evaluate(() => localStorage.setItem("gt.playing.view", "cards"));
  await page.reload();
  await selectGames(page);
  const face = page.locator(`.pc[data-game-id="${a.id}"] .pc-face`);
  await face.click();
  await expect(face).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("region", { name: "Edit selected games" }).getByRole("button", { name: "Drop" }).click();
  await expect(page.getByText("Dropped 1 game.")).toBeVisible();
  expect((await detail(page, a.id)).playthroughs[0]).toMatchObject({ active: false, result: "dropped" });
});

test("Completed: score and set the platform of several games at once", async ({ page }) => {
  const [a, b] = [await newGame(page, "Done A"), await newGame(page, "Done B")];
  for (const g of [a, b]) await post(page, `api/games/${g.id}/complete`, { score: 4, completedOn: iso(2) });
  await page.goto("completed");
  await expect(page.getByRole("heading", { name: "Completed", level: 1 })).toBeVisible();
  await page.getByRole("searchbox", { name: "Search completed titles" }).fill(TAG);
  const rows = page.locator("table.sheet tbody tr[data-id]");
  await expect(rows).toHaveCount(2);
  await rows.nth(0).getByRole("checkbox", { name: "Select row" }).check();
  await rows.nth(1).getByRole("checkbox", { name: "Select row" }).check();
  const bar = page.getByRole("region", { name: "Edit selected games" });
  await expect(bar).toContainText("2 selected");
  await bar.getByRole("button", { name: "Set score" }).click();
  await page.getByRole("menuitem", { name: "9/10" }).click();
  await expect(page.getByText("Scored 2 games 9/10.")).toBeVisible();
  await expect.poll(async () => (await detail(page, a.id)).completions[0]!.score).toBe(9);
  await expect.poll(async () => (await detail(page, b.id)).completions[0]!.score).toBe(9);
  await bar.getByRole("button", { name: "Set platform" }).click();
  await page.getByRole("textbox", { name: "Another platform" }).fill("Steam Deck");
  await page.getByRole("button", { name: "Set", exact: true }).click();
  await expect(page.getByText("Platform set to Steam Deck for 2 games.")).toBeVisible();
  for (const g of [a, b]) expect(((await (await page.request.get(`api/games/${g.id}`)).json()) as { game: { platform: string } }).game.platform).toBe("Steam Deck");
});

// ── Calendar week card ──

test("Calendar: a week total opens a summary of that week", async ({ page }) => {
  const g = await newGame(page, "Week");
  const pt = (await detail(page, g.id)).playthroughs[0]!.id;
  await post(page, `api/playthroughs/${pt}/sessions`, { duration: 95, playedOn: iso(0) });
  await post(page, `api/playthroughs/${pt}/sessions`, { duration: 20, playedOn: iso(0) });
  await page.goto("calendar");
  await expect(page.getByRole("heading", { name: "Calendar", level: 1 })).toBeVisible();
  const mon = (() => { const d = new Date(`${iso(0)}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); })();
  const chip = page.getByRole("button", { name: new RegExp(`^Week of ${new Date(`${mon}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}:`) });
  await chip.click();
  const card = page.getByRole("region", { name: /^Week of / });
  await expect(card).toBeVisible();
  await expect(card.getByText("Time played")).toBeVisible();
  await expect(card.getByRole("list", { name: "Games played this week" })).toContainText(g.title);
  await expect(card.getByRole("list", { name: "Games played this week" })).toContainText("1h 55m");
  await expect(card.getByText("Sessions")).toBeVisible();
  await card.getByRole("button", { name: "Close the week summary" }).click();
  await expect(card).toBeHidden();
  await chip.click();
  await card.getByRole("button", { name: "Open the week" }).click();
  await expect(page).toHaveURL(/view=week/);
});

// ── Search finds achievements and runs ──

test("search finds an achievement and a named run and opens the game there", async ({ page }) => {
  const g = await newGame(page, "Search");
  const pt = (await detail(page, g.id)).playthroughs[0]!.id;
  const ach = `Zzyzx ${TAG}`;
  await post(page, "api/achievements", { gameId: g.id, name: ach });
  const run = `Quokka ${TAG} run`;
  const r = await page.request.patch(`api/playthroughs/${pt}`, { headers: H, data: { name: run } });
  expect(r.ok()).toBe(true);
  await page.goto("./");
  await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  await page.keyboard.press("/");
  const search = page.getByRole("combobox", { name: "Search" });
  await search.fill("zzyzx");
  const opt = page.getByRole("option", { name: new RegExp(ach) });
  await expect(opt).toBeVisible();
  await expect(opt).toContainText(g.title);
  await opt.click();
  await expect(page.getByRole("dialog", { name: g.title })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Achievements" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await page.keyboard.press("/");
  await search.fill("quokka");
  const runOpt = page.getByRole("option", { name: new RegExp(run) });
  await expect(runOpt).toBeVisible();
  await runOpt.click();
  await expect(page.getByRole("tab", { name: "Runs" })).toHaveAttribute("aria-selected", "true");
});

// ── Run timeline marks ──

test("the run timeline marks a real shelve and resume, not a guess", async ({ page }) => {
  const g = await newGame(page, "Marks");
  const pt = (await detail(page, g.id)).playthroughs[0]!.id;
  await post(page, `api/playthroughs/${pt}/sessions`, { duration: 40, playedOn: iso(3) });
  await post(page, `api/games/${g.id}/end-run`, { result: "shelved" });
  await post(page, `api/games/${g.id}/start`, { target: "Main", mode: "continue" });
  await page.goto(`playing?game=${g.id}`);
  await page.getByRole("tab", { name: "Runs" }).click();
  const flag = page.locator(".rt-flag[data-has]");
  await expect(flag).toHaveCount(1);
  await expect(flag).toContainText("Shelved");
  await expect(flag).toContainText("Resumed");
  await expect(page.locator(".rt-flag[data-approx]")).toHaveCount(0);
});

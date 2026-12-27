/**
 * Round 37: "Sync Steam" for one game and for everything, and the sync the "Mark complete" window starts. Steam is stood
 * in for with page.route: the games are real (made-up ones, removed afterwards), only what Steam would answer is not.
 */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const headers = { "x-gt-client": "1" };
const made: number[] = [];

test.afterEach(async ({ request }) => {
  for (const id of made.splice(0)) await request.delete(`api/games/${id}`, { headers });
});

async function addGame(request: APIRequestContext, o: { linked?: boolean; minutes?: number } = {}) {
  const title = `Zz e2e steam ${Date.now()}`;
  const steamAppId = o.linked === false ? undefined : 900_000_000 + (Date.now() % 1_000_000);
  const res = await request.post("api/games", { headers, data: { title, status: "playing", steamAppId, platform: "PC", owned: true } });
  expect(res.ok()).toBeTruthy();
  const id = ((await res.json()) as { result: { id: number } }).result.id;
  made.push(id);
  const run = (await detail(request, id)).playthroughs[0]!;
  expect((await request.patch(`api/playthroughs/${run.id}`, { headers, data: { played: o.minutes ?? 100 } })).ok()).toBeTruthy();
  return { id, title, runId: run.id };
}

const detail = async (request: APIRequestContext, id: number) =>
  (await (await request.get(`api/games/${id}`)).json()) as { game: { status: string }; playthroughs: { id: number }[]; completions: { playedMin: number | null }[] };

/** The server has Steam set up. */
const steamIsSetUp = (page: Page) =>
  page.route("**/api/achievements/sync/status", (r) =>
    r.fulfill({ json: { configured: true, enabled: true, running: false, lastRunAt: null, lastRun: null, nextRunAt: null, tracked: 1 } }),
  );

/** The two lines of a game sync that a test may want different. */
type Part = { achievements?: null; achievementsMessage?: string };

interface Steam {
  calls: number;
  /** Lets the answers that are being held back go. */
  release: () => void;
}

/** One game's sync: Steam has 12h 40m for it. `hold` keeps the answer back, `fail` is how many asks go wrong first. */
async function fakeGameSync(page: Page, request: APIRequestContext, game: { id: number; title: string; runId: number }, o: { hold?: boolean; fail?: number; activityIds?: number[]; part?: Part } = {}): Promise<Steam> {
  let open!: () => void;
  const gate = new Promise<void>((done) => (open = done));
  const steam: Steam = { calls: 0, release: () => open() };
  await page.route(`**/api/games/${game.id}/steam-sync`, async (route) => {
    const n = ++steam.calls;
    if (o.hold) await gate;
    if (n <= (o.fail ?? 0)) return route.fulfill({ status: 503, json: { error: { code: "unavailable", message: "Steam is busy. Try again later." } } });
    // What the real server would have written, so the screens behind show it too.
    if ((await detail(request, game.id)).game.status === "playing") await request.patch(`api/playthroughs/${game.runId}`, { headers, data: { played: 760 } });
    await route.fulfill({
      json: {
        gameId: game.id,
        title: game.title,
        playtime: { state: "added", addedMin: 80, steamMin: 760, message: null },
        achievements: { added: 0, unlocked: 3, unlockedRare: 0, total: 40, unlockedTotal: 31 },
        achievementsMessage: null,
        details: { state: "unchanged", filled: [], message: null },
        playedMin: 760,
        clockStartMin: 0,
        runMin: 760,
        startedOn: null,
        activityIds: o.activityIds ?? [],
        ...o.part,
      },
    });
  });
  return steam;
}

/** The finish window, opened from the game's details. */
async function openFinish(page: Page, id: number) {
  await page.goto(`playing?game=${id}`);
  await page.getByRole("dialog").getByRole("button", { name: "Mark complete" }).click();
  const dlg = page.getByRole("dialog", { name: "Mark complete" });
  await expect(dlg).toBeVisible();
  return dlg;
}

test("game details: the button is there at the side, in the middle and on a phone, and one Undo takes all of it back", async ({ page, request }) => {
  const game = await addGame(request);
  await steamIsSetUp(page);
  const steam = await fakeGameSync(page, request, game, { activityIds: [987654322, 987654321] });
  const undone: number[] = [];
  await page.route("**/api/activity/*/undo", (r) => {
    undone.push(Number(new URL(r.request().url()).pathname.split("/").at(-2)));
    return r.fulfill({ json: { result: {}, activityId: 1 } });
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`playing?game=${game.id}`);
  const drawer = page.getByRole("dialog");
  const button = drawer.getByRole("button", { name: "Sync Steam" });
  await expect(button).toBeVisible();
  await expect(button).toHaveAttribute("title", /Not synced yet/);
  await button.click();
  await expect(page.getByText(`Synced ${game.title}: 1h 20m added, 3 achievements unlocked.`)).toBeVisible();
  expect(steam.calls).toBe(1);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => undone).toEqual([987654322, 987654321]);

  await drawer.getByRole("button", { name: "Open in the middle" }).click();
  await expect(drawer.getByRole("button", { name: "Open at the side" })).toBeVisible();
  await expect(button).toBeVisible();
  await drawer.getByRole("button", { name: "Open at the side" }).click();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`playing?game=${game.id}`);
  await expect(button).toBeVisible();
  // The close button's size, with a 44px tap area around it.
  const box = (await button.boundingBox())!;
  expect(box.width).toBe((await drawer.getByRole("button", { name: "Close game details" }).boundingBox())!.width);
  expect(await button.evaluate((el) => { const r = el.getBoundingClientRect(); return el === document.elementFromPoint(r.left - 1, r.top - 1); })).toBe(true);
  // A real tap: nothing on the sheet (its drag strip) may lie over the button.
  await button.click();
  await expect.poll(() => steam.calls).toBe(2);
  await expect(page.getByText(`Synced ${game.title}:`, { exact: false })).toBeVisible();
});

test("right-click menu and Ctrl+K sync one game", async ({ page, request }) => {
  const game = await addGame(request);
  await steamIsSetUp(page);
  const steam = await fakeGameSync(page, request, game);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("playing");
  await page.locator(`[data-game-id="${game.id}"]`).first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Sync from Steam" }).click();
  await expect(page.getByText(`Synced ${game.title}: 1h 20m added, 3 achievements unlocked.`)).toBeVisible();
  expect(steam.calls).toBe(1);

  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Search" }).fill(`sync ${game.title}`);
  const answered = page.waitForResponse(`**/api/games/${game.id}/steam-sync`);
  await page.getByRole("option", { name: `Sync ${game.title} from Steam` }).click();
  await answered;
  expect(steam.calls).toBe(2);
});

test("page heads: one press syncs everything and ends in one message", async ({ page }) => {
  await steamIsSetUp(page);
  const calls: string[] = [];
  await page.route("**/api/steam/sync", (r) => {
    calls.push("play");
    return r.fulfill({ json: { configured: true, playtime: { lastRunAt: new Date().toISOString(), lastError: null, addedMin: 130 }, wishlist: { lastRunAt: null, lastError: null, added: 1 } } });
  });
  await page.route("**/api/achievements/sync", (r) => {
    calls.push("achievements");
    return r.fulfill({ json: { at: new Date().toISOString(), games: 4, added: 0, unlocked: 3, unlockedRare: 0, skipped: 0, stoppedBecause: null } });
  });
  for (const [width, path] of [[1280, "./"], [390, "playing"]] as const) {
    calls.length = 0;
    await page.setViewportSize({ width, height: 900 });
    await page.goto(path);
    const button = page.getByRole("button", { name: "Sync Steam" });
    await expect(button).toBeVisible();
    await button.click();
    await expect(page.getByText("Synced with Steam: 2h 10m of play time added, 3 achievements unlocked, 1 game added to your wishlist.")).toBeVisible();
    expect(calls.sort()).toEqual(["achievements", "play"]);
    if (width === 390) expect((await button.boundingBox())!.width).toBeLessThanOrEqual(48);
  }
});

test("finishing: the sync starts with the window and fills the fresh hours", async ({ page, request }) => {
  const game = await addGame(request);
  await steamIsSetUp(page);
  const steam = await fakeGameSync(page, request, game, { hold: true });
  const dlg = await openFinish(page, game.id);
  await expect(dlg.getByRole("status")).toContainText("Getting the latest from Steam…");
  await expect(dlg.getByLabel("Hours played")).toHaveValue("1h 40m");
  steam.release();
  await expect(dlg.getByRole("status")).toContainText("Up to date with Steam: 12h 40m played, 31 of 40 achievements.");
  await expect(dlg.getByLabel("Hours played")).toHaveValue("12h 40m");
  await expect(dlg.getByLabel(/Mastered/)).not.toBeChecked();
  // Silent: no message of its own.
  await expect(page.getByText(/^Synced /)).toHaveCount(0);
  await dlg.getByRole("button", { name: "Mark complete" }).click();
  await expect(page.getByText(`${game.title} marked complete.`)).toBeVisible();
  expect((await detail(request, game.id)).completions.map((c) => c.playedMin)).toEqual([760]);
  expect(steam.calls).toBe(1);
});

test("finishing: hours you typed are kept, with Steam's offered beside them", async ({ page, request }) => {
  const game = await addGame(request);
  await steamIsSetUp(page);
  const steam = await fakeGameSync(page, request, game, { hold: true });
  const dlg = await openFinish(page, game.id);
  const hours = dlg.getByLabel("Hours played");
  await hours.fill("5h");
  steam.release();
  const use = dlg.getByRole("button", { name: "Use 12h 40m from Steam" });
  await expect(use).toBeVisible();
  await expect(hours).toHaveValue("5h");
  await use.click();
  await expect(hours).toHaveValue("12h 40m");
  await expect(use).toHaveCount(0);
  await hours.fill("9h");
  await dlg.getByRole("button", { name: "Mark complete" }).click();
  await expect(page.getByText(`${game.title} marked complete.`)).toBeVisible();
  expect((await detail(request, game.id)).completions.map((c) => c.playedMin)).toEqual([540]);
});

test("finishing: pressed during the sync, it finishes once, with the fresh hours", async ({ page, request }) => {
  const game = await addGame(request);
  await steamIsSetUp(page);
  const steam = await fakeGameSync(page, request, game, { hold: true });
  let completes = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith(`/api/games/${game.id}/complete`)) completes++;
  });
  const dlg = await openFinish(page, game.id);
  await dlg.getByRole("button", { name: "Mark complete" }).click();
  await expect(dlg.getByRole("button", { name: "Syncing…" })).toBeDisabled();
  await dlg.getByLabel("Review").fill("Zz still typing");
  expect(completes).toBe(0);
  steam.release();
  await expect(page.getByText(`${game.title} marked complete.`)).toBeVisible();
  expect((await detail(request, game.id)).completions.map((c) => c.playedMin)).toEqual([760]);
  expect(completes).toBe(1);
});

test("finishing: after ten seconds you can finish without waiting", async ({ page, request }) => {
  const game = await addGame(request);
  await steamIsSetUp(page);
  const steam = await fakeGameSync(page, request, game, { hold: true });
  const dlg = await openFinish(page, game.id);
  await dlg.getByRole("button", { name: "Mark complete" }).click();
  const now = dlg.getByRole("button", { name: "Finish without waiting" });
  await expect(now).toHaveCount(0);
  await expect(now).toBeVisible({ timeout: 15_000 });
  await now.click();
  await expect(page.getByText(`${game.title} marked complete.`)).toBeVisible();
  expect((await detail(request, game.id)).completions.map((c) => c.playedMin)).toEqual([100]);
  steam.release();
  await expect(page.getByRole("dialog", { name: "Mark complete" })).toHaveCount(0);
  await expect(page.getByText(/^Synced |start playing/i)).toHaveCount(0);
});

test("finishing: closing the window drops a waiting finish", async ({ page, request }) => {
  const game = await addGame(request);
  await steamIsSetUp(page);
  const steam = await fakeGameSync(page, request, game, { hold: true });
  const dlg = await openFinish(page, game.id);
  await dlg.getByRole("button", { name: "Mark complete" }).click();
  await dlg.getByRole("button", { name: "Cancel" }).click();
  await expect(dlg).toHaveCount(0);
  const answered = page.waitForResponse(`**/api/games/${game.id}/steam-sync`);
  steam.release();
  await answered;
  await page.waitForTimeout(500);
  expect((await detail(request, game.id)).game.status).toBe("playing");
});

test("finishing: a failed sync says so, can be tried again, and doesn't stop you", async ({ page, request }) => {
  const game = await addGame(request);
  await steamIsSetUp(page);
  const steam = await fakeGameSync(page, request, game, { fail: 1 });
  const dlg = await openFinish(page, game.id);
  await expect(dlg.getByRole("status")).toContainText("Couldn't sync with Steam. Steam is busy. Try again later.");
  await expect(dlg.getByLabel("Hours played")).toHaveValue("1h 40m");
  await expect(dlg.getByRole("button", { name: "Mark complete" })).toBeEnabled();
  await dlg.getByRole("button", { name: "Try again" }).click();
  await expect(dlg.getByRole("status")).toContainText("Up to date with Steam");
  await expect(dlg.getByLabel("Hours played")).toHaveValue("12h 40m");
  expect(steam.calls).toBe(2);
  await dlg.getByRole("button", { name: "Cancel" }).click();

  const other = await addGame(request);
  await fakeGameSync(page, request, other, { fail: 9 });
  const again = await openFinish(page, other.id);
  await expect(again.getByRole("status")).toContainText("Couldn't sync with Steam.");
  await again.getByRole("button", { name: "Mark complete" }).click();
  await expect(page.getByText(`${other.title} marked complete.`)).toBeVisible();
  expect((await detail(request, other.id)).completions.map((c) => c.playedMin)).toEqual([100]);
});

test("finishing: if only part of the sync fails while you wait, you're told before anything finishes", async ({ page, request }) => {
  const game = await addGame(request);
  await steamIsSetUp(page);
  const steam = await fakeGameSync(page, request, game, { hold: true, part: { achievements: null, achievementsMessage: "Steam is busy. Try again later." } });
  const dlg = await openFinish(page, game.id);
  await dlg.getByRole("button", { name: "Mark complete" }).click();
  steam.release();
  await expect(dlg.getByRole("status")).toContainText("Couldn't get your achievements from Steam. Steam is busy. Try again later. Up to date: 12h 40m played.");
  await expect(dlg.getByLabel("Hours played")).toHaveValue("12h 40m");
  expect((await detail(request, game.id)).game.status).toBe("playing");
  await dlg.getByRole("button", { name: "Mark complete" }).click();
  await expect(page.getByText(`${game.title} marked complete.`)).toBeVisible();
  expect((await detail(request, game.id)).completions.map((c) => c.playedMin)).toEqual([760]);
});

test("finishing from a Steam suggestion on the dashboard syncs the game too", async ({ page, request }) => {
  const game = await addGame(request);
  await steamIsSetUp(page);
  const steam = await fakeGameSync(page, request, game);
  await page.route("**/api/suggestions", (r) =>
    r.fulfill({ json: { items: [{ id: 987654, gameId: game.id, title: game.title, status: "playing", kind: "mark_complete", reason: "You unlocked “Zz Credits” on Steam.", payload: { playedMin: 100, achievement: "Zz Credits" }, createdAt: new Date().toISOString() }] } }),
  );
  await page.goto("./");
  await page.getByRole("region", { name: "From Steam" }).getByRole("button", { name: "Mark complete" }).click();
  const dlg = page.getByRole("dialog", { name: "Mark complete" });
  await expect(dlg.getByRole("status")).toContainText("Up to date with Steam");
  await expect(dlg.getByLabel("Hours played")).toHaveValue("12h 40m");
  expect(steam.calls).toBe(1);
});

test("a game without Steam looks as before", async ({ page, request }) => {
  const game = await addGame(request, { linked: false });
  await steamIsSetUp(page);
  const asked: string[] = [];
  page.on("request", (r) => r.url().includes("steam-sync") && r.method() === "POST" && asked.push(r.url()));
  await page.goto(`playing?game=${game.id}`);
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByRole("button", { name: "Mark complete" })).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Sync Steam" })).toHaveCount(0);
  await drawer.getByRole("button", { name: "Mark complete" }).click();
  const dlg = page.getByRole("dialog", { name: "Mark complete" });
  await expect(dlg.getByLabel("Hours played")).toHaveValue("1h 40m");
  await expect(dlg.getByText(/Steam/)).toHaveCount(0);
  expect(asked).toEqual([]);
});

test("without Steam set up there are no sync buttons", async ({ page, request }) => {
  const game = await addGame(request);
  await page.goto(`playing?game=${game.id}`);
  await expect(page.getByRole("dialog").getByRole("button", { name: "Mark complete" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sync Steam" })).toHaveCount(0);
});

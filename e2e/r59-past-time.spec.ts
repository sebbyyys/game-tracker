/**
 * Round 59: play time a tracker saw before you pressed Start, logging time on a game you haven't started, and adding a run
 * from before. Makes its own games and time source and removes them.
 */
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });
const H = { "x-gt-client": "e2e" };

const made: number[] = [];
const sources: string[] = [];
test.afterEach(async ({ page }) => {
  for (const id of made.splice(0)) await page.request.delete(`api/games/${id}`, { headers: H });
  for (const name of sources.splice(0)) {
    const all = ((await (await page.request.get("api/time/sources")).json()) as { sources: { id: number; name: string }[] }).sources;
    for (const s of all.filter((x) => x.name === name)) await page.request.delete(`api/time/sources/${s.id}`, { headers: H });
  }
});

async function addGame(page: Page, name: string) {
  const title = `Zz e2e r59 ${name} ${Date.now()}`;
  const res = await page.request.post("api/games", { headers: H, data: { title, owned: true } });
  expect(res.ok()).toBeTruthy();
  const id = ((await res.json()) as { result: { id: number } }).result.id;
  made.push(id);
  return { id, title };
}

interface Detail {
  game: { status: string };
  playthroughs: { playedMin: number; startedOn: string | null; active: boolean }[];
  completions: { completedOn: string; playedMin: number | null; score: number | null }[];
  waitingTime: { minutes: number; source: string } | null;
}
const read = async (page: Page, id: number) => (await (await page.request.get(`api/games/${id}`)).json()) as Detail;
/** Noon, `n` days ago. */
const ago = (n: number) => `${new Date(Date.now() - n * 86_400_000).toLocaleDateString("sv")}T12:00:00.000Z`;

/** A tracker sees 2h and then 1h of play on a game nobody has started, so the game has time waiting. */
async function seedWaiting(page: Page, game: { id: number }) {
  const source = `E2E r59 ${Date.now()}`;
  sources.push(source);
  const report = async (totalMin: number, at: string) => {
    const res = await page.request.post("api/time/report", { headers: H, data: { source, kind: "prism", key: "k", totalMin, at } });
    expect(res.ok()).toBeTruthy();
  };
  await report(100, ago(3));
  const links = ((await (await page.request.get("api/time/sources")).json()) as { links: { id: number; sourceName: string }[] }).links;
  const link = links.find((l) => l.sourceName === source)!;
  expect((await page.request.patch(`api/time/links/${link.id}`, { headers: H, data: { gameId: game.id } })).ok()).toBeTruthy();
  await report(220, ago(2));
  await report(280, ago(1));
}

async function undoFromToast(page: Page, text: string | RegExp) {
  await page.locator(".toast", { hasText: text }).getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".toast", { hasText: /Undone[.:]/ })).toBeVisible();
}

test("Start playing offers the time a tracker already saw, and Undo gives it back", async ({ page }) => {
  const game = await addGame(page, "waiting");
  await seedWaiting(page, game);
  await expect.poll(async () => (await read(page, game.id)).waitingTime?.minutes).toBe(180);

  await page.goto(`backlog?game=${game.id}`);
  await page.getByRole("dialog").getByRole("button", { name: "Start playing" }).click();
  const dlg = page.getByRole("dialog", { name: "Start playing" });
  // The tracker goes by its kind, as in the play history.
  const row = dlg.getByRole("checkbox", { name: "Add the 3h 00m Prism already counted" });
  await expect(row).toBeChecked();
  await expect(row).toHaveAccessibleDescription(/^2h 00m on .+, 1h 00m on .+$/);
  const firstDay = ago(2).slice(0, 10);
  await expect(dlg.getByLabel("Started on")).toHaveValue(firstDay);
  await row.uncheck();
  await expect(dlg.getByLabel("Started on")).toHaveValue(ago(0).slice(0, 10));
  await row.check();
  await dlg.getByRole("button", { name: "Start playing" }).click();

  await expect(page.locator(".toast", { hasText: "moved to Now playing with 3h 00m from Prism." })).toBeVisible();
  await expect.poll(async () => (await read(page, game.id)).playthroughs[0]).toMatchObject({ playedMin: 180, startedOn: firstDay, active: true });
  await undoFromToast(page, "moved to Now playing");
  await expect.poll(async () => read(page, game.id)).toMatchObject({ game: { status: "backlog" }, playthroughs: [], waitingTime: { minutes: 180 } });
});

test("Log time from the Backlog on a computer starts the game", async ({ page }) => {
  const game = await addGame(page, "backlog log");
  await page.goto("backlog");
  await page.getByRole("searchbox", { name: "Search backlog titles" }).fill(game.title);
  const row = page.locator(`tbody tr[data-game-id="${game.id}"]`);
  await row.click({ button: "right", position: { x: 40, y: 12 } });
  await page.getByRole("menuitem", { name: "Log time…" }).click();
  const dlg = page.getByRole("dialog", { name: "Log time" });
  await dlg.getByLabel("How long").fill("45m");
  await dlg.getByRole("button", { name: "Log time", exact: true }).click();
  await expect.poll(async () => read(page, game.id)).toMatchObject({ game: { status: "playing" }, playthroughs: [{ playedMin: 45 }] });
  await undoFromToast(page, "moved to Now playing");
  await expect.poll(async () => read(page, game.id)).toMatchObject({ game: { status: "backlog" }, playthroughs: [] });

  // The row's own menu has it too.
  await row.getByRole("button", { name: `More actions for ${game.title}` }).click();
  await page.getByRole("menuitem", { name: "Log time", exact: true }).click();
  await expect(dlg).toBeVisible();
});

test("Another game… on a calendar day logs time on a game that isn't in progress", async ({ page }) => {
  const game = await addGame(page, "calendar");
  const day = ago(5).slice(0, 10);
  await page.goto(`calendar?view=day&date=${day}`);
  await page.locator("main").getByRole("button", { name: "Log time", exact: true }).first().click();
  await page.getByRole("menuitem", { name: "Another game…" }).click();
  const dlg = page.getByRole("dialog", { name: "Log time" });
  await dlg.getByRole("combobox", { name: "Game" }).fill(game.title);
  await dlg.getByRole("option", { name: game.title }).click();
  await expect(dlg.getByLabel("Day played")).toHaveValue(day);
  await dlg.getByLabel("How long").fill("1h 30m");
  await dlg.getByRole("button", { name: "Log time", exact: true }).click();
  await expect.poll(async () => read(page, game.id)).toMatchObject({ game: { status: "playing" }, playthroughs: [{ playedMin: 90, startedOn: day }] });
  await expect(page.locator(".cal-game", { hasText: game.title }).first()).toContainText("1h 30m");
  await undoFromToast(page, "moved to Now playing");
  await expect.poll(async () => read(page, game.id)).toMatchObject({ game: { status: "backlog" }, playthroughs: [] });
});

test("a finished past run with a score is added from the Runs tab, takes time on a day of its own, and can be undone", async ({ page }) => {
  const game = await addGame(page, "past run");
  await page.goto(`backlog?game=${game.id}`);
  await page.getByRole("tab", { name: "Runs" }).click();
  await page.getByRole("button", { name: "Add a past run" }).click();
  const dlg = page.getByRole("dialog", { name: "Add a past run" });
  const add = dlg.getByRole("button", { name: "Add run" });
  await expect(add).toBeDisabled();
  await dlg.getByLabel("Started on (optional)").fill("2024-01-05");
  await dlg.getByLabel("Ended on").fill("2024-02-01");
  await dlg.getByLabel("Hours (optional)").fill("12h");
  await dlg.getByRole("group", { name: "Score" }).getByRole("button", { name: "8", exact: true }).click();
  await expect(dlg).toContainText("stays in Backlog");
  await add.click();

  await expect.poll(async () => read(page, game.id)).toMatchObject({
    game: { status: "backlog" },
    playthroughs: [{ playedMin: 720, active: false }],
    completions: [{ completedOn: "2024-02-01", playedMin: 720, score: 8 }],
  });
  await expect(page.getByRole("tabpanel")).toContainText("12h");

  // Time on the run that is over: the day has to be one of its own, and the hours it filled in follow.
  await page.getByRole("tab", { name: "Play history" }).click();
  await page.getByRole("tabpanel").getByRole("button", { name: "Play time", exact: true }).click();
  await page.getByRole("button", { name: "Log time on playthrough 1" }).click();
  const log = page.getByRole("dialog", { name: "Log time" });
  await log.getByLabel("How long").fill("30m");
  await log.getByLabel("Day played").fill("2024-03-01");
  await expect(log.getByRole("alert")).toContainText("Pick a day in it.");
  await expect(log.getByRole("button", { name: "Log time", exact: true })).toBeDisabled();
  await log.getByLabel("Day played").fill("2024-01-20");
  await log.getByRole("button", { name: "Log time", exact: true }).click();
  await expect.poll(async () => (await read(page, game.id)).completions[0]?.playedMin).toBe(750);
  await undoFromToast(page, "0h 30m");
  await expect.poll(async () => (await read(page, game.id)).completions[0]?.playedMin).toBe(720);

  const acts = ((await (await page.request.get("api/activity", { params: { limit: "20" } })).json()) as { items: { id: number; action: string; summary: string; undoneAt: string | null }[] }).items;
  const added = acts.find((a) => a.action === "playthrough.add" && !a.undoneAt && a.summary.includes(game.title))!;
  expect((await page.request.post(`api/activity/${added.id}/undo`, { headers: H })).ok()).toBeTruthy();
  expect(await read(page, game.id)).toMatchObject({ playthroughs: [], completions: [] });
});

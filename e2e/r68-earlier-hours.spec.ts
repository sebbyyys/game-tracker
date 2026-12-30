/**
 * Round 68: hours Steam counted before a run. The start window asks where they go, and a run that already shows them can
 * have them left out from the Runs tab, Story finished and Mark complete. Makes its own games and removes them.
 */
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });
const H = { "x-gt-client": "e2e" };
const stamp = `Zz r68 Lantern Keep ${Date.now() % 1_000_000}`;
const DAYS = [180, 270, 300, 75, 180]; // 16h 45m
const LOGGED = 1005;
const BEFORE = 1127; // 18h 47m
const TOTAL = BEFORE + LOGGED; // 35h 32m
const OFFER = "Includes 18h 47m Steam counted before this run.";
const LOOKS = ["classic", "midnight", "lamplight", "handheld"];

const iso = (back: number) => {
  const d = new Date();
  d.setDate(d.getDate() - back);
  return d.toLocaleDateString("sv");
};

type G = { id: number; title: string };
const made: number[] = [];
let n = 0;

test.afterEach(async ({ page }) => {
  for (const id of made.splice(0)) await page.request.delete(`api/games/${id}`, { headers: H });
});

async function post(page: Page, path: string, data?: object) {
  const res = await page.request.post(path, { headers: H, data });
  expect(res.ok(), await res.text()).toBeTruthy();
  return (await res.json()).result;
}

/** No Steam key here, so the total a sync would have stored is put in through a backup. */
async function steamTotal(page: Page, id: number, min: number) {
  const backup = (await (await page.request.get("api/backup")).json()) as { games: { id: number; steamPlaytimeMin?: number | null }[] };
  backup.games.find((g) => g.id === id)!.steamPlaytimeMin = min;
  const res = await page.request.post("api/restore", { headers: H, data: backup });
  expect(res.ok(), await res.text()).toBeTruthy();
}

async function addGame(page: Page, playedBefore: boolean): Promise<G> {
  const title = `${stamp} ${++n}`;
  const { id } = await post(page, "api/games", { title, platform: "PC", owned: true, playedBefore });
  made.push(id as number);
  return { id: id as number, title };
}

/** A game not started yet, with 18h 47m on Steam. */
async function waitingToStart(page: Page, playedBefore: boolean) {
  const g = await addGame(page, playedBefore);
  await steamTotal(page, g.id, BEFORE);
  return g;
}

/** The reported case: five days of play on a run that started at 0, so it shows Steam's whole total. */
async function showingTotal(page: Page, playedBefore = true) {
  const g = await addGame(page, playedBefore);
  const { playthrough } = await post(page, `api/games/${g.id}/start`, { target: "Main", startedOn: iso(4), clockStart: 0 });
  for (const [i, min] of DAYS.entries()) await post(page, `api/playthroughs/${playthrough.id}/sessions`, { duration: min, playedOn: iso(4 - i) });
  await steamTotal(page, g.id, TOTAL);
  return g;
}

const full = async (page: Page, id: number) =>
  (await (await page.request.get(`api/games/${id}`)).json()) as {
    playthroughs: { clockStartMin: number; playedMin: number; storyMin: number | null }[];
    completions: { playedMin: number | null; storyMin: number | null }[];
  };
const run = async (page: Page, id: number) => (await full(page, id)).playthroughs[0]!;

const win = (page: Page, g: G) => page.getByRole("dialog", { name: g.title });
const toast = (page: Page, text: string | RegExp) => page.locator(".toast", { hasText: text });
const leftOut = (g: G) => `Left the 18h 47m from before the run out of ${g.title}.`;
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function undoLeftOut(page: Page, g: G) {
  await toast(page, leftOut(g)).getByRole("button", { name: "Undo" }).click();
  await expect(toast(page, /Undone[.:]/)).toBeVisible();
}

async function openStart(page: Page, g: G) {
  await page.goto(`backlog?game=${g.id}`);
  await win(page, g).getByRole("button", { name: "Start playing" }).click();
  return page.getByRole("dialog", { name: "Start playing" });
}

async function openRuns(page: Page, g: G, view = "playing") {
  await page.goto(`${view}?game=${g.id}`);
  await win(page, g).getByRole("tab", { name: "Runs" }).click();
  return win(page, g).getByRole("tabpanel");
}

/** Story finished: a button beside the others, or behind More on a phone. */
async function openStory(page: Page, g: G) {
  await page.goto(`playing?game=${g.id}`);
  if (page.viewportSize()!.width < 768) {
    await win(page, g).locator(".dw-bar").getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Story finished…" }).click();
  } else await win(page, g).getByRole("button", { name: "Story finished…" }).click();
  return page.getByRole("dialog", { name: "Story finished" });
}

async function openComplete(page: Page, g: G) {
  await page.goto(`playing?game=${g.id}`);
  await win(page, g).getByRole("button", { name: "Mark complete" }).click();
  return page.getByRole("dialog", { name: "Mark complete" });
}

test("the start window: played before starts from 0 unless you say the time is part of the run", async ({ page }) => {
  const from = await waitingToStart(page, true);
  let dlg = await openStart(page, from);
  await expect(dlg.getByText("Steam already has 18h 47m")).toBeVisible();
  await expect(dlg.getByRole("button", { name: "From before" })).toHaveAttribute("aria-pressed", "true");
  await expect(dlg.getByText("This run starts from 0. The 18h 47m stays in the game's total.")).toBeVisible();
  await expect(dlg.getByLabel("Already played (optional)")).toHaveCount(0);
  await dlg.getByRole("button", { name: "Start playing" }).click();
  await expect.poll(() => run(page, from.id)).toMatchObject({ clockStartMin: BEFORE, playedMin: BEFORE });

  const part = await waitingToStart(page, true);
  dlg = await openStart(page, part);
  await dlg.getByRole("button", { name: "Part of this run" }).click();
  await expect(dlg.getByText("This run counts all of Steam's time.")).toBeVisible();
  await dlg.getByRole("button", { name: "Start playing" }).click();
  await expect.poll(() => run(page, part.id)).toMatchObject({ clockStartMin: 0, playedMin: 0 });
});

test("a game you were halfway through keeps its time", async ({ page }) => {
  const g = await waitingToStart(page, false);
  const dlg = await openStart(page, g);
  await expect(dlg.getByRole("button", { name: "Part of this run" })).toHaveAttribute("aria-pressed", "true");
  await dlg.getByRole("button", { name: "Start playing" }).click();
  await expect.poll(() => run(page, g.id)).toMatchObject({ clockStartMin: 0, playedMin: 0 });

  // And one already going: the line is only an offer, so finishing without it saves all of the time.
  const going = await showingTotal(page, false);
  const done = await openComplete(page, going);
  await expect(done.getByLabel("Hours played")).toHaveValue("35h 32m");
  await expect(done.getByText(OFFER)).toBeVisible();
  await done.getByRole("button", { name: "Mark complete" }).click();
  await expect.poll(async () => (await full(page, going.id)).completions[0]?.playedMin).toBe(TOTAL);
  expect(await run(page, going.id)).toMatchObject({ clockStartMin: 0 });
});

test("Runs tab: Leave it out takes the time off the run, and Undo puts it back", async ({ page }) => {
  const g = await showingTotal(page);
  const panel = await openRuns(page, g);
  await expect(panel.getByText("35h 32m over 5 days")).toBeVisible();
  await expect(panel.getByText(OFFER)).toBeVisible();
  await panel.getByRole("button", { name: "Leave it out" }).click();
  await expect(toast(page, leftOut(g))).toBeVisible();
  await expect(panel.getByText("16h 45m over 5 days")).toBeVisible();
  await expect(panel.getByText("18h 47m was already on the clock.")).toBeVisible();
  await expect(panel.getByText(OFFER)).toHaveCount(0);
  expect(await run(page, g.id)).toMatchObject({ clockStartMin: BEFORE, playedMin: TOTAL });
  // Play history's heading for the run says the same.
  await win(page, g).getByRole("tab", { name: "Play history" }).click();
  await panel.getByRole("button", { name: "Play time", exact: true }).click();
  await expect(panel.getByRole("region", { name: "Playthrough 1" }).getByRole("heading").locator("..")).toContainText("16h 45m");
  await win(page, g).getByRole("tab", { name: "Runs" }).click();

  await undoLeftOut(page, g);
  await expect(panel.getByText("35h 32m over 5 days")).toBeVisible();
  await expect(panel.getByText(OFFER)).toBeVisible();
  expect(await run(page, g.id)).toMatchObject({ clockStartMin: 0, playedMin: LOGGED });
});

test("Runs tab: a finished run is put right too", async ({ page }) => {
  const g = await showingTotal(page);
  await post(page, `api/games/${g.id}/complete`, { completedOn: iso(0), played: "35h 32m" }); // as the window saves it
  expect((await full(page, g.id)).completions[0]!.playedMin).toBe(TOTAL);
  const panel = await openRuns(page, g, "completed");
  await panel.getByRole("button", { name: "Leave it out" }).click();
  await expect(toast(page, leftOut(g))).toBeVisible();
  await expect.poll(async () => (await full(page, g.id)).completions[0]!.playedMin).toBe(LOGGED);
  await expect(panel.getByText(OFFER)).toHaveCount(0);
  await undoLeftOut(page, g);
  await expect.poll(async () => (await full(page, g.id)).completions[0]!.playedMin).toBe(TOTAL);
});

test("Story finished: the hours follow, and Undo gives the time back", async ({ page }) => {
  const g = await showingTotal(page);
  let dlg = await openStory(page, g);
  await expect(dlg.getByLabel("Story hours")).toHaveValue("35h 32m");
  await dlg.getByRole("button", { name: "Leave it out" }).click();
  await expect(dlg.getByLabel("Story hours")).toHaveValue("16h 45m");
  // Undone at once, before anything else is saved on the run.
  await page.keyboard.press("Escape");
  await expect(dlg).toHaveCount(0);
  await undoLeftOut(page, g);
  await expect.poll(async () => (await run(page, g.id)).clockStartMin).toBe(0);

  dlg = await openStory(page, g);
  await expect(dlg.getByLabel("Story hours")).toHaveValue("35h 32m");
  await dlg.getByRole("button", { name: "Leave it out" }).click();
  await expect(dlg.getByLabel("Story hours")).toHaveValue("16h 45m");
  await expect(dlg.getByText(OFFER)).toHaveCount(0);
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect(toast(page, `Story finished in ${g.title}.`)).toBeVisible();
  await expect.poll(async () => (await run(page, g.id)).storyMin).toBe(LOGGED);
  expect(await run(page, g.id)).toMatchObject({ clockStartMin: BEFORE });
});

test("Mark complete: the hours follow and are saved, typed hours stay, and Undo", async ({ page }) => {
  const g = await showingTotal(page);
  let dlg = await openComplete(page, g);
  await expect(dlg.getByLabel("Hours played")).toHaveValue("35h 32m");
  await dlg.getByRole("button", { name: "Leave it out" }).click();
  await expect(dlg.getByLabel("Hours played")).toHaveValue("16h 45m");
  await expect(dlg.getByText(OFFER)).toHaveCount(0);
  await dlg.getByRole("button", { name: "Mark complete" }).click();
  await expect.poll(async () => (await full(page, g.id)).completions[0]?.playedMin).toBe(LOGGED);

  const typed = await showingTotal(page);
  dlg = await openComplete(page, typed);
  await dlg.getByLabel("Hours played").fill("20h");
  await dlg.getByRole("button", { name: "Leave it out" }).click();
  await expect(toast(page, leftOut(typed))).toBeVisible();
  await expect(dlg.getByLabel("Hours played")).toHaveValue("20h");
  await page.keyboard.press("Escape");
  await expect(dlg).toHaveCount(0);
  await undoLeftOut(page, typed);
  await expect.poll(async () => (await run(page, typed.id)).clockStartMin).toBe(0);
});

for (const look of LOOKS) {
  test(`${look}: the line, its button and the start choice fit on a computer and a phone`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.addInitScript((s) => localStorage.setItem("gt-style", s), look);
    const going = await showingTotal(page);
    const waiting = await waitingToStart(page, true);
    for (const [width, height] of [[1440, 900], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      const shot = (name: string) => page.screenshot({ path: test.info().outputPath(`${look}-${width}-${name}.png`) });
      const panel = await openRuns(page, going);
      await expect(page.locator("html")).toHaveAttribute("data-style", look);
      const button = panel.getByRole("button", { name: "Leave it out" });
      await button.scrollIntoViewIfNeeded();
      await expect(button).toBeInViewport();
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      await shot("runs");

      for (const [name, open] of [["story", openStory], ["complete", openComplete]] as const) {
        const dlg = await open(page, going);
        const inside = dlg.getByRole("button", { name: "Leave it out" });
        await inside.scrollIntoViewIfNeeded();
        await expect(inside).toBeInViewport();
        expect(await sideways(page)).toBeLessThanOrEqual(0);
        expect(await dlg.getByText(OFFER).evaluate((el) => el.parentElement!.scrollWidth - el.parentElement!.clientWidth)).toBeLessThanOrEqual(0);
        await shot(name);
      }

      const dlg = await openStart(page, waiting);
      await expect(dlg.getByRole("button", { name: "Part of this run" })).toBeVisible();
      expect(await sideways(page)).toBeLessThanOrEqual(0);
      await shot("start");
    }
  });
}

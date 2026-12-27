/**
 * Round 54: story time beside the total. "Story finished…" while a game is being played, both times when it is completed,
 * and "Continue for 100%" on a finished game, which is counted once. Makes its own games and removes them.
 */
import { expect, test, type Page } from "@playwright/test";

const H = { "x-gt-client": "e2e" };
const stamp = `Zzstory ${Date.now() % 1_000_000}`;
let n = 0;

const iso = (back: number) => {
  const d = new Date();
  d.setDate(d.getDate() - back);
  return d.toLocaleDateString("sv");
};

type G = { id: number; title: string };
const mine = async (page: Page) => (await (await page.request.get("api/games", { params: { q: stamp } })).json()) as G[];
const full = async (page: Page, id: number) =>
  (await (await page.request.get(`api/games/${id}`)).json()) as {
    game: { status: string };
    playthroughs: { id: number; storyOn: string | null; storyMin: number | null }[];
    completions: { completedOn: string; playedMin: number | null; storyOn: string | null; storyMin: number | null; score: number | null; hundredPercent: boolean | null }[];
  };

test.afterEach(async ({ page }) => {
  for (const g of await mine(page)) await page.request.delete(`api/games/${g.id}`, { headers: H });
});

async function post(page: Page, path: string, data?: object) {
  const res = await page.request.post(path, { headers: H, data });
  expect(res.ok(), await res.text()).toBeTruthy();
  return (await res.json()).result;
}

async function game(page: Page) {
  const title = `${stamp} ${++n}`;
  const added = await post(page, "api/games", { title, platform: "PC", owned: true });
  return { id: added.id as number, title };
}

/** A game on the go since ten days ago, with 10 hours played five days ago and 5 hours two days ago. */
async function playing(page: Page) {
  const g = await game(page);
  const { playthrough } = await post(page, `api/games/${g.id}/start`, { target: "Main", startedOn: iso(10) });
  await post(page, `api/playthroughs/${playthrough.id}/sessions`, { duration: 600, playedOn: iso(5) });
  await post(page, `api/playthroughs/${playthrough.id}/sessions`, { duration: 300, playedOn: iso(2) });
  return g;
}

async function completed(page: Page) {
  const g = await game(page);
  await post(page, `api/games/${g.id}/complete`, { completedOn: iso(3), played: "20h", score: 8, notes: "Liked it" });
  return g;
}

const toast = (page: Page, text: string | RegExp) => page.locator(".toast", { hasText: text });

/** Now playing, List layout: a game's quick editor is behind its row's chevron, or behind More on the game on top. */
async function quickEdit(page: Page, title: string) {
  const chevron = page.getByRole("button", { name: `Quick edit ${title}`, exact: true });
  const top = page.locator(".hero-slide", { has: page.getByRole("heading", { name: title, exact: true }) });
  await expect(chevron.or(top)).toBeVisible();
  if (await chevron.isVisible()) await chevron.click();
  else {
    await top.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: "Quick edit" }).click();
  }
  return page.getByRole("group", { name: `Edit ${title}`, exact: true });
}

test("story finished, then complete: both times are kept and shown", async ({ page }) => {
  const g = await playing(page);
  await page.goto("playing");
  // The game is either on top of the list or in a row under it: its story shows on either, and both have the quick editor.
  const card = page.locator(`.hero-slide[data-game-id="${g.id}"], .pl-item[data-game-id="${g.id}"]`);
  const row = await quickEdit(page, g.title);
  await row.getByRole("button", { name: "Story finished…" }).click();

  const dlg = page.getByRole("dialog", { name: "Story finished" });
  const day = dlg.getByLabel("Finished the story on");
  const hours = dlg.getByLabel("Story hours");
  await expect(day).toHaveValue(iso(0));
  await expect(hours).toHaveValue("15h 00m");
  // An earlier day refills the hours; before anything was played they can't be told.
  await day.fill(iso(4));
  await expect(hours).toHaveValue("10h 00m");
  await day.fill(iso(7));
  await expect(hours).toHaveValue("");
  await expect(dlg.getByText("Hours on that day can't be worked out.")).toBeVisible();
  // Typed hours are left alone, with the worked-out ones offered.
  await hours.fill("11h");
  await day.fill(iso(2));
  await expect(hours).toHaveValue("11h");
  await dlg.getByRole("button", { name: "Use 15h 00m" }).click();
  await day.fill(iso(4));
  await expect(hours).toHaveValue("10h 00m");
  await dlg.getByRole("button", { name: "Save" }).click();

  await expect(toast(page, `Story finished in ${g.title}.`)).toBeVisible();
  await expect(card).toContainText("Story 10h 00m");
  expect((await full(page, g.id)).game.status).toBe("playing");
  await expect(row.getByRole("button", { name: "Edit story time…" })).toBeVisible();

  await row.getByRole("button", { name: "Mark complete" }).click();
  const done = page.getByRole("dialog", { name: "Mark complete" });
  await expect(done.getByLabel("Hours played")).toHaveValue("15h 00m");
  await expect(done.getByLabel("Story hours")).toHaveValue("10h 00m");
  // More story than hours played is said by the field, and nothing is sent.
  await done.getByLabel("Story hours").fill("20h");
  await expect(done.getByText("Story hours can't be more than the hours played.")).toBeVisible();
  await expect(done.getByRole("button", { name: "Mark complete" })).toBeDisabled();
  await done.getByLabel("Story hours").fill("10h");
  await done.getByRole("button", { name: "Mark complete" }).click();
  await expect(toast(page, `${g.title} marked complete.`)).toBeVisible();
  const [c] = (await full(page, g.id)).completions;
  expect(c).toMatchObject({ completedOn: iso(0), playedMin: 900, storyOn: iso(4), storyMin: 600 });

  await page.goto("completed");
  await expect(page.locator(`tr[data-game-id="${g.id}"]`)).toContainText("Story 10h 00m");
  await page.goto(`completed?game=${g.id}`);
  const win = page.getByRole("dialog", { name: g.title });
  await expect(win.getByText("Story 10h 00m", { exact: true }).first()).toBeVisible();
  await win.getByRole("tab", { name: "Runs" }).click();
  await expect(win.getByText("Story 10h 00m · Total 15h 00m").first()).toBeVisible();

  // The completion's own fields: a later story day offers the time played by then.
  await win.getByRole("tab", { name: "Edit" }).click();
  await expect(win.getByLabel("Story finished on")).toHaveValue(iso(4));
  await win.getByLabel("Story finished on").fill(iso(1));
  await win.getByRole("button", { name: "Use 15h 00m" }).click();
  await expect.poll(async () => (await full(page, g.id)).completions[0]).toMatchObject({ storyOn: iso(1), storyMin: 900 });
});

test("continue for 100%, then finish: the game is counted once, and Undo brings the old completion back", async ({ page }) => {
  const g = await completed(page);
  await page.goto(`completed?game=${g.id}`);
  const win = page.getByRole("dialog", { name: g.title });
  await win.getByRole("button", { name: "Continue for 100%" }).click();
  await expect(toast(page, `${g.title} is back in Now playing, going for 100%.`)).toBeVisible();

  await win.getByRole("button", { name: "Mark complete" }).click();
  const dlg = page.getByRole("dialog", { name: "Mark complete" });
  await expect(dlg.getByRole("button", { name: "8", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(dlg.getByLabel("Mastered (100%)")).toBeChecked();
  await expect(dlg.getByLabel("Review")).toHaveValue("Liked it");
  await expect(dlg.getByLabel("Story hours")).toHaveValue("20h 00m");
  await dlg.getByLabel("Hours played").fill("30h");
  await dlg.getByRole("button", { name: "Mark complete" }).click();

  const marked = toast(page, `${g.title} marked complete.`);
  await expect(marked).toBeVisible();
  const after = await full(page, g.id);
  expect(after.completions).toHaveLength(1);
  expect(after.completions[0]).toMatchObject({ completedOn: iso(0), playedMin: 1800, storyOn: iso(3), storyMin: 1200, score: 8, hundredPercent: true });
  await expect(win.getByText("Story 20h 00m", { exact: true }).first()).toBeVisible();
  await win.getByRole("tab", { name: "Runs" }).click();
  await expect(win.getByText("Story 20h 00m · Everything 30h 00m").first()).toBeVisible();
  await win.getByRole("tab", { name: "Overview" }).click();

  await marked.getByRole("button", { name: "Undo" }).click();
  await expect(toast(page, /Undone[.:]/)).toBeVisible();
  const back = await full(page, g.id);
  expect(back.game.status).toBe("playing");
  expect(back.completions).toHaveLength(1);
  expect(back.completions[0]).toMatchObject({ completedOn: iso(3), playedMin: 1200, storyOn: null, storyMin: null, score: 8, hundredPercent: null });
});

test("the right-click menu has both", async ({ page }) => {
  const on = await playing(page);
  await page.goto("playing");
  // On top of the list or in a row under it: both have the game's menu.
  await page.locator(`.hero-slide[data-game-id="${on.id}"], .pl-item[data-game-id="${on.id}"]`).click({ button: "right", position: { x: 40, y: 12 } });
  await page.getByRole("menuitem", { name: "Story finished…" }).click();
  await expect(page.getByRole("dialog", { name: "Story finished" })).toBeVisible();
  await page.keyboard.press("Escape");

  const done = await completed(page);
  await page.goto("completed");
  await page.locator(`tr[data-game-id="${done.id}"]`).click({ button: "right", position: { x: 40, y: 12 } });
  await page.getByRole("menuitem", { name: "Continue for 100%" }).click();
  const moved = toast(page, "going for 100%.");
  await expect(moved).toBeVisible();
  expect((await full(page, done.id)).game.status).toBe("playing");
  await moved.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await full(page, done.id)).game.status).toBe("completed");
});

test("on a phone: from the game window's More menu, a day without hours, then removed", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const g = await playing(page);
  await page.goto(`playing?game=${g.id}`);
  const win = page.getByRole("dialog", { name: g.title });
  const open = async (label: string) => {
    await win.locator(".dw-bar").getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: label }).click();
  };
  await open("Story finished…");
  const dlg = page.getByRole("dialog", { name: "Story finished" });
  await dlg.getByLabel("Story hours").fill("");
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect(toast(page, `Story finished in ${g.title}.`)).toBeVisible();
  await expect.poll(async () => (await full(page, g.id)).playthroughs[0]).toMatchObject({ storyOn: iso(0), storyMin: null });

  await open("Edit story time…");
  const edit = page.getByRole("dialog", { name: "Edit story time" });
  await expect(edit.getByLabel("Story hours")).toHaveValue("");
  await edit.getByRole("button", { name: "Remove story time" }).click();
  await expect.poll(async () => (await full(page, g.id)).playthroughs[0]).toMatchObject({ storyOn: null, storyMin: null });
});

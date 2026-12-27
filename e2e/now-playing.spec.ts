/**
 * Now playing: the three layouts and the shared editor (real dev app, AUTH_MODE=none or E2E_PASSWORD).
 * Every change is undone afterwards through the activity log, so counts and the playing games end as they began.
 */
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });
test.describe.configure({ mode: "serial" });

const H = { "x-gt-client": "1" };
const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toLocaleDateString("sv");

interface Row {
  game: { id: number; title: string };
  playthrough: { id: number; startedOn: string | null; onHold: boolean; playedMin: number; hltbMainMin: number | null; hltbExtraMin: number | null; hltb100Min: number | null; target: string };
  row: { targetMin: number | null; hoursLeftMin: number | null };
}
const view = async (page: Page) => (await (await page.request.get("api/views/playing")).json()) as { rows: Row[] };
const counts = async (page: Page) => (await (await page.request.get("api/counts")).json()) as { backlog: number; playing: number; completed: number };
const playedKey = (r: Row) => JSON.stringify([r.playthrough.id, r.playthrough.startedOn, r.playthrough.onHold, r.playthrough.playedMin, r.playthrough.hltbMainMin, r.playthrough.hltbExtraMin, r.playthrough.hltb100Min, r.playthrough.target]);

/** "Progress towards game length" is off by default and other spec files save the whole settings document; start each test from on. */
async function progressOn(page: Page) {
  const s = (await (await page.request.get("api/settings")).json()) as { playing?: { showProgress?: boolean } };
  if (s.playing?.showProgress === true) return;
  await page.request.put("api/settings", { headers: { "x-gt-client": "1", "content-type": "application/json" }, data: { ...s, playing: { ...s.playing, showProgress: true } } });
}

let before: { counts: Awaited<ReturnType<typeof counts>>; playing: string[]; settings: unknown };
const undo: number[] = [];

test.beforeEach(async ({ page }) => {
  undo.length = 0;
  await page.addInitScript(() => localStorage.setItem("gt-style", "classic")); // the dashboard band is Classic's
  page.on("response", async (r) => {
    if (r.request().method() === "GET" || !/\/api\//.test(r.url()) || /\/undo$/.test(r.url()) || !r.ok()) return;
    try {
      const j = (await r.json()) as { activityId?: number };
      if (j.activityId) undo.push(j.activityId);
    } catch {
      /* not JSON */
    }
  });
  await page.goto("./");
  const status = await (await page.request.get("api/auth/status")).json();
  if (status.authMode === "password" && !status.signedIn) {
    test.skip(!process.env.E2E_PASSWORD, "Instance needs a password: set E2E_PASSWORD");
    await page.getByLabel("Username").fill(process.env.E2E_USERNAME ?? "admin");
    await page.getByLabel("Password").fill(process.env.E2E_PASSWORD!);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  }
  await progressOn(page);
  if (!before) before = { counts: await counts(page), playing: (await view(page)).rows.map(playedKey), settings: (await (await page.request.get("api/settings")).json()).playing };
});

test.afterEach(async ({ page }) => {
  await page.waitForTimeout(500); // let the last write's response be recorded
  for (const id of [...undo].reverse()) await page.request.post(`api/activity/${id}/undo`, { headers: H });
  const now = await view(page);
  expect(now.rows.map(playedKey)).toEqual(before.playing);
  expect(await counts(page)).toEqual(before.counts);
  expect((await (await page.request.get("api/settings")).json()).playing).toEqual(before.settings);
});

const editor = (page: Page, title: string) => page.getByRole("group", { name: `Edit ${title}`, exact: true });
// The layout, the order, time left and picking several are in the header's View menu.
const viewButton = (page: Page) => page.getByRole("button", { name: "View", exact: true });
const viewMenu = (page: Page) => page.getByRole("menu", { name: "View" });
const layoutItem = (page: Page, name: "List" | "Two panes" | "Cards") => viewMenu(page).getByRole("menuitemradio", { name, exact: true });
const timeLeftItem = (page: Page) => viewMenu(page).getByRole("menuitemcheckbox", { name: "Show time left" });
async function expectLayout(page: Page, name: "List" | "Two panes" | "Cards") {
  await viewButton(page).click();
  await expect(layoutItem(page, name)).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(viewMenu(page)).toHaveCount(0);
}
async function hideTimeLeft(page: Page) {
  await viewButton(page).click();
  await timeLeftItem(page).click();
  await viewButton(page).click();
  await expect(layoutItem(page, "List")).toBeVisible();
  await expect(timeLeftItem(page)).toHaveCount(0);
  await page.keyboard.press("Escape");
}
/** List layout: a game's quick editor is behind its row's chevron, or behind More when it is the game on top. */
async function quickEdit(page: Page, title: string) {
  const chevron = page.getByRole("button", { name: `Quick edit ${title}`, exact: true });
  const top = page.locator(".hero-slide", { has: page.getByRole("heading", { name: title, exact: true }) });
  await expect(chevron.or(top)).toBeVisible();
  if (await chevron.isVisible()) await chevron.click();
  else {
    await top.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: "Quick edit" }).click();
  }
}
/** Opens the first game's editor in whichever layout is showing. */
async function openFirst(page: Page, which: "List" | "Two panes" | "Cards", title: string) {
  await page.evaluate((l) => localStorage.setItem("gt.playing.view", l === "List" ? "list" : l === "Cards" ? "cards" : "panes"), which);
  await page.goto("playing");
  if (which === "List") await quickEdit(page, title);
  else if (which === "Two panes") await page.locator(".pp-item", { hasText: title }).click();
  else await page.getByRole("button", { name: `Edit ${title}`, exact: true }).click();
  await expect(editor(page, title)).toBeVisible();
}

test("switch between the three layouts, open the editor in each, and it survives a reload", async ({ page }) => {
  const { rows } = await view(page);
  const first = rows[0]!;
  const title = first.game.title;
  await page.goto("playing");
  await expectLayout(page, "List");
  for (const which of ["Two panes", "Cards", "List"] as const) {
    await viewButton(page).click();
    await layoutItem(page, which).click();
    await expect(viewButton(page)).toBeFocused();
    await expectLayout(page, which);
    await page.reload();
    await page.getByRole("heading", { name: "Now playing", level: 1 }).waitFor();
    await expectLayout(page, which);
  }
  for (const which of ["List", "Two panes", "Cards"] as const) {
    await openFirst(page, which, title);
    await expect(page).toHaveURL(new RegExp(`open=${first.playthrough.id}`));
    await page.reload();
    await expect(editor(page, title)).toBeVisible(); // ?open= survives a reload
    await expect(editor(page, title).getByLabel("Time left")).toBeVisible();
  }
  // Cards: Done flips back; List: Escape closes.
  await page.getByRole("button", { name: "Done" }).click();
  await expect(editor(page, title)).toBeHidden();
  await openFirst(page, "List", title);
  await page.keyboard.press("Escape");
  await expect(editor(page, title)).toBeHidden();
});

test("keyboard: arrows move between rows, Enter shows the game on top, the chevron edits and Escape closes", async ({ page }) => {
  const { rows } = await view(page);
  await page.evaluate(() => localStorage.setItem("gt.playing.view", "list"));
  await page.goto("playing");
  const heads = page.locator(".pl-head");
  // The list can still be settling when it first shows, so start again from the first row if the key came too early.
  await expect(async () => {
    await heads.first().focus();
    await page.keyboard.press("ArrowDown");
    await expect(heads.nth(1)).toBeFocused({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  const next = (await page.locator(".pl-item").nth(1).getAttribute("aria-label"))!;
  await page.keyboard.press("Enter");
  await expect(page.locator(".hero-slide .hero-title")).toHaveText(next);
  await expect(page.locator(".hero-title button")).toBeFocused();
  const chevron = page.locator(".pl-exp").first();
  await chevron.press("Enter");
  await expect(page.getByRole("group", { name: /^Edit / })).toBeVisible();
  await expect(chevron).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("group", { name: /^Edit / })).toBeHidden();
  await expect(chevron).toBeFocused();
  // The game on top has no row: More opens its editor under the card, and Escape hands focus back.
  const more = page.locator(".hero").getByRole("button", { name: "More", exact: true });
  await more.press("Enter");
  await page.getByRole("menuitem", { name: "Quick edit" }).press("Enter");
  await expect(editor(page, next)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(editor(page, next)).toBeHidden();
  await expect(more).toBeFocused();
  expect(rows.length).toBeGreaterThan(1);
});

test("Time left is editable: it sets your own target time, and Use HowLongToBeat puts it back", async ({ page }) => {
  const { rows } = await view(page);
  const r = rows.find((x) => x.row.targetMin != null)!;
  const field = { Main: "hltbMainMin", "Main+Extra": "hltbExtraMin", "100%": "hltb100Min" }[r.playthrough.target] as "hltbMainMin";
  await openFirst(page, "List", r.game.title);
  const ed = editor(page, r.game.title);
  await expect(ed.getByText("From HowLongToBeat.")).toBeVisible();
  const left = ed.getByLabel("Time left");
  await left.fill("2h");
  await left.press("Enter");
  await expect(ed.getByText("Your own time.")).toBeVisible();
  const after = (await view(page)).rows.find((x) => x.playthrough.id === r.playthrough.id)!;
  expect(after.playthrough[field]).toBe(r.playthrough.playedMin + 120);
  expect(after.row.hoursLeftMin).toBe(120);
  await expect(ed.getByLabel("Time left")).toHaveValue("2h 00m");
  // Bad input: a message, nothing saved.
  await left.fill("soon");
  await left.press("Enter");
  await expect(ed.locator(".hint.bad")).toBeVisible();
  expect((await view(page)).rows.find((x) => x.playthrough.id === r.playthrough.id)!.playthrough[field]).toBe(r.playthrough.playedMin + 120);
  await left.press("Escape");
  await ed.getByRole("button", { name: "Use HowLongToBeat" }).click();
  await expect(ed.getByText("From HowLongToBeat.")).toBeVisible();
  expect((await view(page)).rows.find((x) => x.playthrough.id === r.playthrough.id)!.playthrough[field]).toBeNull();
});

test("Started on can be changed", async ({ page }) => {
  const { rows } = await view(page);
  const r = rows[0]!;
  await openFirst(page, "Two panes", r.game.title);
  const day = iso(3);
  await editor(page, r.game.title).getByLabel("Started on").fill(day);
  await expect.poll(async () => (await view(page)).rows.find((x) => x.playthrough.id === r.playthrough.id)!.playthrough.startedOn).toBe(day);
});

test("On hold moves a game to the On hold group and out of the header total", async ({ page }) => {
  const { rows } = await view(page);
  await page.evaluate(() => localStorage.setItem("gt.playing.view", "list"));
  await page.goto("playing");
  const onTop = await page.locator(".hero-slide .hero-title").innerText();
  const r = rows.find((x) => x.row.hoursLeftMin != null && x.game.title !== onTop)!;
  await openFirst(page, "List", r.game.title);
  const sub = page.locator(".page-head p");
  await expect(sub).toContainText(`${rows.length} games`);
  await expect(sub).not.toContainText("on hold");
  await editor(page, r.game.title).getByRole("switch", { name: "On hold" }).click();
  await expect(page.getByRole("heading", { name: "On hold", level: 2 })).toBeVisible();
  await expect(sub).toContainText(`${rows.length - 1} games`);
  await expect(sub).toContainText("1 on hold");
  // The held game is the last one in the list.
  await expect(page.locator(".pl-item").last()).toContainText(r.game.title);
  await editor(page, r.game.title).getByRole("switch", { name: "On hold" }).click();
  await expect(page.getByRole("heading", { name: "On hold", level: 2 })).toBeHidden();
  await expect(sub).not.toContainText("on hold");
});

test("a session shows in the editor and can be deleted", async ({ page }) => {
  const { rows } = await view(page);
  const r = rows[0]!;
  const sessions = async () => ((await (await page.request.get(`api/sessions?gameId=${r.game.id}`)).json()) as { playthroughId: number }[]).filter((s) => s.playthroughId === r.playthrough.id).length;
  const n = await sessions();
  const added = await page.request.post(`api/playthroughs/${r.playthrough.id}/sessions`, { headers: H, data: { duration: "30m" } });
  expect(added.ok()).toBe(true);
  undo.push(((await added.json()) as { activityId: number }).activityId);
  await openFirst(page, "Cards", r.game.title);
  const ed = editor(page, r.game.title);
  await expect(ed.getByRole("list", { name: /^Sessions for / }).getByRole("listitem")).toHaveCount(n + 1);
  expect(await sessions()).toBe(n + 1);
  await ed.getByRole("button", { name: /^Delete 0h 30m session/ }).first().click();
  await expect(ed.getByRole("listitem")).toHaveCount(n);
  expect(await sessions()).toBe(n);
});

test("hiding time left removes it from the page, the editor and the dashboard", async ({ page }) => {
  const { rows } = await view(page);
  const r = rows[0]!;
  await openFirst(page, "List", r.game.title);
  const sub = page.locator(".page-head p");
  await expect(sub).toContainText("left between them");
  await hideTimeLeft(page);
  await expect(sub).not.toContainText("left between them");
  await expect(sub).toContainText(`${rows.length} games`);
  await expect(editor(page, r.game.title).getByLabel("Time left")).toHaveCount(0);
  await expect(page.locator(".pl-left")).toHaveCount(0);
  await page.goto("./");
  await expect(page.locator(".pband .pr").first()).toBeVisible();
  await expect(page.locator(".pband .pr-left")).toHaveCount(0);
  await expect(page.locator(".pband .sum")).not.toContainText("left between");
  await progressOn(page);
  await page.goto("playing");
  await expect(page.locator(".page-head p")).toContainText("left between them");
});

test("with progress off, no target figures show in any layout, the editor or the dashboard band", async ({ page }) => {
  const { rows } = await view(page);
  const r = rows.find((x) => x.row.targetMin != null)!;
  await page.goto("playing");
  await hideTimeLeft(page);
  const noTarget = async () => {
    await expect(page.getByRole("progressbar")).toHaveCount(0);
    await expect(page.locator(".pbar")).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText(/\d+h \d+m of \d+h \d+m/);
    await expect(page.locator("main")).not.toContainText(/\d+h(?: \d+m)? \/ \d+h/);
    await expect(page.locator("main")).not.toContainText(/\d+% of /);
  };
  for (const which of ["List", "Two panes", "Cards"] as const) {
    await openFirst(page, which, r.game.title);
    await noTarget();
    const ed = editor(page, r.game.title);
    await expect(ed.getByLabel("Target time")).toHaveCount(0);
    await expect(ed.getByLabel("Time left")).toHaveCount(0);
    await expect(ed.getByRole("button", { name: "100%" })).toBeVisible(); // the target choice is your data: still editable
    await expect(ed.getByText("Estimated finish")).toHaveCount(0);
    await expect(ed.getByLabel("Played", { exact: true })).toBeVisible();
    await expect(ed.getByText("Last played")).toBeVisible();
  }
  await page.goto("./");
  await expect(page.locator(".pband .pr").first()).toBeVisible();
  await expect(page.locator(".pband .pbar")).toHaveCount(0);
  await expect(page.locator(".pband")).not.toContainText(/\d+% of /);
  await expect(page.locator(".pband dt", { hasText: "Target" })).toHaveCount(0);
  await expect(page.locator(".pband .pct.played").first()).toContainText("played");
  await progressOn(page);
  await page.goto("playing");
  await viewButton(page).click();
  await expect(timeLeftItem(page)).toHaveAttribute("aria-checked", "true");
});

test("with progress on, the target figures and the editor's target fields are back", async ({ page }) => {
  const { rows } = await view(page);
  const r = rows.find((x) => x.row.targetMin != null)!;
  await openFirst(page, "List", r.game.title);
  await expect(page.locator(".pbar").first()).toBeVisible();
  await expect(page.locator("main")).toContainText(/\d+h \d+m of \d+h \d+m/);
  await expect(editor(page, r.game.title).getByLabel("Target time")).toBeVisible();
});

test("the continue card shows its details and no last-7-days text appears", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem("gt.playing.view", "list"));
  await page.goto("playing");
  const hero = page.locator("section.hero");
  await expect(hero).toBeVisible();
  await expect(hero.locator(".hero-stats")).toBeVisible();
  await expect(hero.getByText("Game time")).toBeVisible();
  await expect(hero.getByText("Last played")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Add time to / })).toHaveCount(0);
  await expect(page.getByText(/Done by /)).toHaveCount(0);
  await expect(hero.getByRole("complementary", { name: /^About / })).toBeVisible();
  await expect(page.getByText(/last 7 days|Nothing logged/)).toHaveCount(0);
});

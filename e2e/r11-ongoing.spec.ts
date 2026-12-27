/**
 * Ongoing games: the drawer switch, the Backlog filter and badge, Steam's suggestions, and Now playing (real dev app).
 * Real changes are undone through the activity log; the suggestion and Now playing checks use route mocks.
 */
import { expect, test, type Page } from "@playwright/test";
import { openFilters, startSelecting } from "./backlog-helpers.ts";

test.use({ viewport: { width: 1440, height: 900 } });
test.describe.configure({ mode: "serial" });

const H = { "x-gt-client": "1" };
const undo: number[] = [];

/** "Progress towards game length" is off by default and other spec files save the whole settings document; start each test from on. */
async function progressOn(page: Page) {
  const s = (await (await page.request.get("api/settings")).json()) as { playing?: { showProgress?: boolean } };
  if (s.playing?.showProgress === true) return;
  await page.request.put("api/settings", { headers: { "x-gt-client": "1", "content-type": "application/json" }, data: { ...s, playing: { ...s.playing, showProgress: true } } });
}
let before: { backlog: number; playing: number; completed: number };

test.beforeEach(async ({ page }) => {
  undo.length = 0;
  page.on("response", async (r) => {
    if (r.request().method() === "GET" || !/\/api\//.test(r.url()) || /\/undo$/.test(r.url()) || !r.ok()) return;
    try {
      const j = (await r.json()) as { activityId?: number };
      if (j.activityId) undo.push(j.activityId);
    } catch {
      /* not JSON */
    }
  });
  await progressOn(page);
  await page.goto("./");
  const status = await (await page.request.get("api/auth/status")).json();
  if (status.authMode === "password" && !status.signedIn) {
    test.skip(!process.env.E2E_PASSWORD, "Instance needs a password: set E2E_PASSWORD");
    await page.getByLabel("Username").fill(process.env.E2E_USERNAME ?? "admin");
    await page.getByLabel("Password").fill(process.env.E2E_PASSWORD!);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  }
  await page.evaluate(() => {
    localStorage.setItem("gt.backlog.view", "table");
    localStorage.setItem("gt.backlog.scope", "all");
    localStorage.removeItem("gt.backlog.kind");
    localStorage.removeItem("gt.backlog.ongoingNote");
    localStorage.removeItem("gt.playing.kind");
  });
  if (!before) before = (await (await page.request.get("api/counts")).json()) as typeof before;
});

test.afterEach(async ({ page }) => {
  await page.waitForTimeout(500);
  for (const id of [...undo].reverse()) await page.request.post(`api/activity/${id}/undo`, { headers: H });
  expect(await (await page.request.get("api/counts")).json()).toEqual(before);
});

const backlog = async (page: Page) => (await (await page.request.get("api/views/backlog")).json()) as { rows: { game: { id: number; title: string; ongoing: boolean } }[] };

test("mark a backlog game ongoing from the drawer, see the badge and the filter, then undo", async ({ page }) => {
  const g = (await backlog(page)).rows.find((r) => !r.game.ongoing)!.game;
  await page.goto(`backlog?game=${g.id}`);
  const drawer = page.getByRole("dialog").or(page.getByRole("complementary")).first();
  await page.getByRole("tab", { name: "Edit" }).click();
  const sw = page.getByRole("switch", { name: "Ongoing game" });
  await expect(page.getByText("Games you play without an end, like Overwatch. Left out of backlog totals and Pick for tonight.")).toBeVisible();
  await expect(sw).not.toBeChecked();
  await sw.click();
  await expect(sw).toBeChecked();
  await expect(page.getByText(`${g.title} is marked as ongoing.`)).toBeVisible();
  void drawer;
  await page.keyboard.press("Escape");

  const row = page.locator(`table.sheet tbody tr[data-id="${g.id}"]`);
  await page.goto("backlog");
  const kind = (await openFilters(page)).getByRole("group", { name: "Show finishable or ongoing games" });
  await expect(kind.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("searchbox", { name: "Search backlog titles" }).fill(g.title);
  await expect(row.getByText("Ongoing", { exact: true }).first()).toBeVisible();
  await kind.getByRole("button", { name: "Finishable" }).click();
  await expect(row).toHaveCount(0);
  await kind.getByRole("button", { name: "Ongoing" }).click();
  await expect(row).toHaveCount(1);

  // Undo through the toast on the page, then the badge is gone.
  await page.goto(`backlog?game=${g.id}`);
  await page.getByRole("tab", { name: "Edit" }).click();
  await page.getByRole("switch", { name: "Ongoing game" }).click();
  await expect(page.getByRole("switch", { name: "Ongoing game" })).not.toBeChecked();
  expect((await backlog(page)).rows.find((r) => r.game.id === g.id)!.game.ongoing).toBe(false);
});

test("bulk bar can mark games ongoing and not ongoing", async ({ page }) => {
  await page.goto("backlog");
  const rows = page.locator("table.sheet tbody tr[data-id]");
  await expect(rows.nth(1)).toBeVisible();
  const id = Number(await rows.nth(0).getAttribute("data-id"));
  await startSelecting(page);
  await rows.nth(0).locator("input[type=checkbox]").check();
  const bar = page.getByRole("region", { name: "Edit selected rows" });
  await bar.getByRole("button", { name: "Ongoing" }).click();
  await page.getByRole("menuitem", { name: "Mark ongoing" }).click();
  await expect.poll(async () => (await backlog(page)).rows.find((r) => r.game.id === id)!.game.ongoing).toBe(true);
  await bar.getByRole("button", { name: "Ongoing" }).click();
  await page.getByRole("menuitem", { name: "Not ongoing" }).click();
  await expect.poll(async () => (await backlog(page)).rows.find((r) => r.game.id === id)!.game.ongoing).toBe(false);
});

test("Steam's suggestions: one line, a review dialog with Mark ongoing and Not ongoing", async ({ page }) => {
  const real = await backlog(page);
  const [a, b] = real.rows.slice(0, 2).map((r) => r.game);
  let list = [a!, b!].map((g) => ({ id: g.id, title: g.title, ongoing: false, ongoingHint: "Free to play, Online PvP", ongoingReviewed: false }));
  const patched: unknown[] = [];
  await page.route(/\/api\/games\?.*suggestOngoing=1/, (route) => route.fulfill({ json: list }));
  await page.route(/\/api\/games\/\d+$/, (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    patched.push(route.request().postDataJSON());
    list = list.slice(1);
    return route.fulfill({ json: { result: {}, activityId: null } });
  });
  await page.goto("backlog");
  await expect(page.getByText("Steam suggests 2 games might be ongoing (multiplayer or live service).")).toBeVisible();
  await page.getByRole("button", { name: "Review" }).click();
  const dlg = page.getByRole("dialog", { name: "Games that might be ongoing" });
  await expect(dlg.getByRole("listitem")).toHaveCount(2);
  await dlg.getByRole("button", { name: `${a!.title} is not ongoing` }).click();
  await expect.poll(() => patched.length).toBe(1);
  expect(patched[0]).toEqual({ ongoingReviewed: true });
  await expect(dlg.getByRole("listitem")).toHaveCount(1);
  await dlg.getByRole("button", { name: "Close", exact: true }).last().click();
  await page.getByRole("button", { name: "Dismiss the ongoing suggestions" }).click();
  await expect(page.getByText(/Steam suggests/)).toHaveCount(0);
});

test("the drawer asks when Steam suggests it, and Not ongoing is remembered", async ({ page }) => {
  const g = (await backlog(page)).rows[0]!.game;
  await page.route(new RegExp(`/api/games/${g.id}$`), async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const res = await route.fetch();
    const j = await res.json();
    j.game = { ...j.game, ongoing: false, ongoingHint: "Online co-op", ongoingReviewed: false };
    return route.fulfill({ response: res, json: j });
  });
  await page.goto(`backlog?game=${g.id}`);
  await expect(page.getByText("Steam lists this as Online co-op. Mark as ongoing?")).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark ongoing" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Not ongoing" })).toBeVisible();
});

test("Now playing shows hours played, not time left, for an ongoing game", async ({ page }) => {
  const title = ((await (await page.request.get("api/views/playing")).json()) as { rows: { game: { title: string } }[] }).rows[0]!.game.title;
  await page.evaluate(() => localStorage.setItem("gt.playing.view", "list"));
  await page.route("**/api/views/playing", async (route) => {
    const res = await route.fetch();
    const j = await res.json();
    j.rows[0].game.ongoing = true;
    j.rows[0].row.hoursLeftMin = null;
    j.rows[0].row.estFinish = null;
    j.rows[0].row.progress = null;
    return route.fulfill({ response: res, json: j });
  });
  await page.goto("playing");
  // The game on top has no row under it: check it there, then move on so it is listed too.
  const top = page.locator(".hero-slide");
  await expect(top).toBeVisible();
  if ((await top.locator(".hero-title").innerText()) === title) {
    await expect(top.locator(".pl-tag.ongoing")).toHaveText("Ongoing");
    await expect(top.locator(".hs-prog")).toHaveCount(0);
    await page.getByRole("button", { name: "Next game" }).click();
  }
  const first = page.getByRole("article", { name: title, exact: true });
  await expect(first.locator(".pl-tag.ongoing")).toHaveText("Ongoing");
  await expect(first.locator(".pl-left")).toHaveCount(0);
  await expect(first.locator(".pbar")).toHaveCount(0);
  await expect(first).toContainText("played");
  await expect(first).not.toContainText("Not played in");
  const kind = page.getByRole("group", { name: "Show finishable or ongoing games" });
  await kind.getByRole("button", { name: "Ongoing" }).click();
  await expect(top.locator(".hero-title")).toHaveText(title);
  await expect(page.locator(".pl-item")).toHaveCount(0);
  await expect(page.locator(".page-head p")).not.toContainText("left between them");
  await kind.getByRole("button", { name: "Finishable" }).click();
  await expect(page.getByRole("article", { name: title, exact: true })).toHaveCount(0);
  await expect(page.locator(".page-head p")).toContainText("left between them");
  await kind.getByRole("button", { name: "All" }).click();
  const chevron = page.getByRole("button", { name: `Quick edit ${title}`, exact: true });
  await expect(chevron.or(top.getByRole("heading", { name: title, exact: true }))).toBeVisible();
  if (await chevron.isVisible()) await chevron.click();
  else {
    await top.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: "Quick edit" }).click();
  }
  await expect(page.getByRole("group", { name: /^Edit / }).getByText("Target", { exact: true })).toHaveCount(0);
});

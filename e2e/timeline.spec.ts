/**
 * Play timeline and Time to finish dashboard panels. A completion's start date is set through the API for the test and
 * undone afterwards (counts stay as they were). Needs AUTH_MODE=none, or E2E_PASSWORD.
 */
import { expect, test, type Page } from "@playwright/test";
import { pickOption } from "./select-helpers.ts";

test.use({ viewport: { width: 1440, height: 900 } });

const KEY = "gt.dashboard.layout";
const W = { "x-gt-client": "1" };

async function open(page: Page) {
  await page.goto("./");
  const status = await (await page.request.get("api/auth/status")).json();
  if (status.authMode === "password" && !status.signedIn) {
    test.skip(!process.env.E2E_PASSWORD, "Instance needs a password: set E2E_PASSWORD");
    await page.getByLabel("Username").fill(process.env.E2E_USERNAME ?? "admin");
    await page.getByLabel("Password").fill(process.env.E2E_PASSWORD!);
    await page.getByRole("button", { name: "Sign in" }).click();
  }
  await page.evaluate((k) => localStorage.removeItem(k), KEY);
  await page.goto("./");
  await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
}

const counts = async (page: Page) => (await (await page.request.get("api/counts")).json()) as { backlog: number; playing: number; completed: number };
const activities: number[] = [];
test.afterEach(async ({ page }) => {
  for (const id of activities.splice(0).reverse()) await page.request.post(`api/activity/${id}/undo`, { headers: W });
});
const card = (page: Page, title: string) => page.locator(".chart-card", { has: page.getByRole("heading", { name: title }) });

test("the play timeline, added, shows a bar for a dated completion, switches year and shows a table", async ({ page }) => {
  await open(page);
  // A panel of its own since the Stats card took over by default.
  await page.evaluate((k) => localStorage.setItem(k, JSON.stringify({ v: 2, order: [], vis: { timeline: true }, size: {} })), KEY);
  const before = await counts(page);
  const list = (await (await page.request.get("api/completions")).json()) as { id: number; gameId: number; completedOn: string; startedOn: string | null }[];
  const target = list.find((c) => !c.startedOn)!;
  const g = (await (await page.request.get(`api/games/${target.gameId}`)).json()) as { game: { title: string } };
  const game = g.game;
  {
    const startedOn = new Date(Date.parse(`${target.completedOn}T00:00:00Z`) - 22 * 86_400_000).toISOString().slice(0, 10);
    const res = await page.request.patch(`api/completions/${target.id}`, { data: { startedOn }, headers: W });
    expect(res.ok()).toBe(true);
    activities.push(((await res.json()) as { activityId: number }).activityId);

    await page.goto("./");
    const tl = card(page, "Play timeline");
    await expect(tl).toBeVisible();
    await expect(tl.locator(".tl-legend")).toContainText("Playing");
    const bar = tl.getByRole("button", { name: new RegExp(`^${game.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: Started`) });
    await expect(bar.first()).toBeVisible();
    await expect(bar.first()).toHaveAttribute("aria-label", /23 days/);

    // Hover tooltip and click opens the drawer.
    await bar.first().hover();
    await expect(page.getByRole("tooltip")).toContainText("23 days");
    await bar.first().click();
    await expect(page).toHaveURL(new RegExp(`game=${target.gameId}`));
    await page.keyboard.press("Escape");

    // Year selector.
    await pickOption(page, tl.getByRole("combobox", { name: "Timeline period" }), "Last 12 months");
    await expect(tl.locator(".tl-bar").first()).toBeVisible();

    // Table view.
    await tl.getByRole("button", { name: "Table" }).click();
    await expect(tl.getByRole("columnheader", { name: "Started" })).toBeVisible();
    await expect(tl.getByRole("columnheader", { name: "Days" })).toBeVisible();
    await expect(tl.getByRole("row", { name: new RegExp(game.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).first()).toContainText("23");
  }
  await page.request.post(`api/activity/${activities.pop()!}/undo`, { headers: W });
  await expect.poll(() => counts(page)).toMatchObject(before);
});

test("Time to finish can be added from Edit dashboard", async ({ page }) => {
  await open(page);
  await expect(page.getByRole("heading", { name: "Time to finish" })).toHaveCount(0);
  await page.getByRole("button", { name: "Edit dashboard" }).click();
  await page.getByRole("button", { name: "Add chart" }).click();
  await page.getByRole("menuitem", { name: "Time to finish" }).click();
  const c = card(page, "Time to finish");
  await expect(c).toBeVisible();
  if (await c.getByRole("button", { name: "Table" }).count()) {
    await c.getByRole("button", { name: "Table" }).click();
    await expect(c.getByRole("cell", { name: "Same day" })).toBeVisible();
  } else await expect(c.locator(".chart-empty")).toContainText("start date");
  await page.evaluate((k) => localStorage.removeItem(k), KEY);
});

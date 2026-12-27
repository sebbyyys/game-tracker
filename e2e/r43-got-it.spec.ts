/**
 * Round 43: a game's date is the day you got it (wishlist: the day you wanted it). Adding by hand fills it in, buying a
 * wishlist game moves it to today with Undo, and the screens say "Got it on". Makes its own games and removes them.
 */
import { expect, test, type Page } from "@playwright/test";
import { openFilters } from "./backlog-helpers.ts";

test.use({ viewport: { width: 1280, height: 900 } });
const H = { "x-gt-client": "e2e" };
const STAMP = Date.now().toString(36);
const today = new Date().toLocaleDateString("sv");
let made: number[] = [];

async function game(page: Page, title: string, data: object = {}) {
  const res = await page.request.post("api/games", { headers: H, data: { title, ...data } });
  expect(res.ok(), await res.text()).toBeTruthy();
  const id = (await res.json()).result.id as number;
  made.push(id);
  return id;
}
type G = { id: number; title: string; owned: boolean; status: string; addedOn: string | null };
const read = async (page: Page, id: number) => (await (await page.request.get(`api/games/${id}`)).json()).game as G;
const state = async (page: Page, id: number) => {
  const g = await read(page, id);
  return { owned: g.owned, addedOn: g.addedOn };
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("gt-style", "classic"));
});
test.afterEach(async ({ page }) => {
  for (const id of made.splice(0)) await page.request.delete(`api/games/${id}`, { headers: H });
});

const sheet = (page: Page) => page.getByRole("dialog", { name: "Add game" });
async function byHand(page: Page, title: string) {
  await page.goto("backlog");
  await page.getByRole("button", { name: "Add game", exact: true }).first().click();
  await sheet(page).getByRole("button", { name: "Enter details by hand" }).click();
  await sheet(page).getByLabel("Title", { exact: true }).fill(title);
}
/** Press Add game and give back the new game, noted for removal. */
async function add(page: Page, title: string) {
  await sheet(page).getByRole("button", { name: "Add game" }).click();
  await expect(sheet(page)).toBeHidden();
  const all = (await (await page.request.get("api/games", { params: { q: title } })).json()) as G[];
  const g = all.find((x) => x.title === title)!;
  made.push(g.id);
  return read(page, g.id);
}

test("Add game fills in today, and keeps what you change or clear", async ({ page }) => {
  const kept = `Zz e2e got today ${STAMP}`;
  await byHand(page, kept);
  await expect(sheet(page).getByLabel("Got it on")).toHaveValue(today);
  expect((await add(page, kept)).addedOn).toBe(today);

  const changed = `Zz e2e got changed ${STAMP}`;
  await byHand(page, changed);
  const date = sheet(page).getByLabel("Got it on");
  await date.fill("2999-01-01");
  await expect(sheet(page).getByText("Pick today or an earlier day.")).toBeVisible();
  await expect(sheet(page).getByRole("button", { name: "Add game" })).toBeDisabled();
  await date.fill("2025-03-04");
  await expect(sheet(page).getByText("Pick today or an earlier day.")).toHaveCount(0);
  expect((await add(page, changed)).addedOn).toBe("2025-03-04");

  const cleared = `Zz e2e got cleared ${STAMP}`;
  await byHand(page, cleared);
  await sheet(page).getByLabel("Got it on").fill("");
  // A later finish date doesn't bring it back.
  await sheet(page).getByRole("button", { name: "Completed", exact: true }).click();
  await sheet(page).getByLabel("Finished on", { exact: true }).fill("2025-02-02");
  await expect(sheet(page).getByLabel("Got it on")).toHaveValue("");
  expect((await add(page, cleared)).addedOn).toBeNull();
});

test("until you touch it, the date is never after the start or finish date, and the label follows the status", async ({ page }) => {
  const title = `Zz e2e got finished ${STAMP}`;
  await byHand(page, title);
  const s = sheet(page);
  await s.getByRole("button", { name: "Wishlist", exact: true }).click();
  await expect(s.getByLabel("Wishlisted on")).toHaveValue(today);
  await expect(s.getByLabel("Got it on")).toHaveCount(0);
  await s.getByRole("button", { name: "Now playing", exact: true }).click();
  await s.getByLabel("Started on").first().fill("2025-05-05");
  await expect(s.getByLabel("Got it on")).toHaveValue("2025-05-05");
  await s.getByRole("button", { name: "Completed", exact: true }).click();
  await expect(s.getByLabel("Got it on")).toHaveValue(today);
  await s.getByLabel("Finished on", { exact: true }).fill("2025-04-04");
  await expect(s.getByLabel("Got it on")).toHaveValue("2025-04-04");
  const g = await add(page, title);
  expect([g.status, g.addedOn]).toEqual(["completed", "2025-04-04"]);
});

test("buying a wishlist game from its menu dates it today, and Undo puts the old date back", async ({ page }) => {
  const title = `Zz e2e got wished ${STAMP}`;
  const id = await game(page, title, { owned: false, addedOn: "2026-01-03" });
  await page.goto("wishlist");
  await page.getByRole("button", { name: `More actions for ${title}` }).click();
  await page.getByRole("menuitem", { name: "Mark as bought" }).click();
  const toast = page.locator(".toast").filter({ hasText: `Marked ${title} as bought` });
  await expect(toast).toBeVisible();
  expect(await state(page, id)).toEqual({ owned: true, addedOn: today });
  const log = (await (await page.request.get("api/activity", { params: { q: title } })).json()) as { items?: { summary: string }[] } | { summary: string }[];
  const summaries = (Array.isArray(log) ? log : (log.items ?? [])).map((a) => a.summary);
  expect(summaries).toContain(`Marked ${title} as owned (on the wishlist since 3 Jan 2026)`);
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => state(page, id)).toEqual({ owned: false, addedOn: "2026-01-03" });
  await expect(page.locator(".toast").filter({ hasText: `Undone. ${title} is marked as not owned again.` })).toBeVisible();
});

test("the drawer, the editor and the timeline use the right words", async ({ page }) => {
  const owned = await game(page, `Zz e2e got owned ${STAMP}`, { addedOn: "2025-07-07" });
  const wish = await game(page, `Zz e2e got wanted ${STAMP}`, { owned: false, addedOn: "2026-01-03" });
  const drawer = page.getByRole("dialog").last();
  const fact = (label: string) => drawer.locator("dt", { hasText: new RegExp(`^${label}$`) });
  const open = async (id: number, tab: string) => {
    await page.goto(`backlog?game=${id}`);
    await drawer.getByRole("tab", { name: tab }).click();
  };

  await open(owned, "Overview");
  await expect(fact("Got it")).toBeVisible();
  await expect(fact("Wishlisted")).toHaveCount(0);
  await open(owned, "Play history");
  await expect(drawer.locator(".gtl-item")).toContainText(["You got it"]);

  await open(wish, "Overview");
  await expect(fact("Wishlisted")).toBeVisible();
  await open(wish, "Play history");
  await expect(drawer.locator(".gtl-item")).toContainText(["Added to your wishlist"]);

  // In the editor the label follows the Owned tick at once, and the date is today once the answer is in.
  await open(wish, "Edit");
  await expect(drawer.getByLabel("Wishlisted on")).toHaveValue("2026-01-03");
  await drawer.getByLabel("Owned (untick for wishlist)").click(); // controlled: ticks once the answer is applied
  await expect(drawer.getByLabel("Got it on")).toHaveValue(today);
  await expect(drawer.getByLabel("Wishlisted on")).toHaveCount(0);
  // Not owned again: the date stays.
  await drawer.getByLabel("Owned (untick for wishlist)").click();
  await expect(drawer.getByLabel("Wishlisted on")).toHaveValue(today);
  expect(await state(page, wish)).toEqual({ owned: false, addedOn: today });
});

test("Backlog's Clear all sits on one line with the filters", async ({ page }) => {
  await game(page, `Zz e2e got clear ${STAMP}`);
  await page.goto("backlog");
  await page.getByRole("searchbox", { name: "Search backlog titles" }).fill("Zz e2e got clear");
  // A chip beside it: the kind, chosen in the filters.
  const panel = await openFilters(page);
  await panel.getByRole("button", { name: /^Finishable/ }).click();
  await panel.getByRole("button", { name: "Close" }).click();
  const clear = page.locator(".bx-chips").getByRole("button", { name: "Clear all" });
  await expect(clear).toBeVisible();
  const box = (await clear.boundingBox())!;
  expect(box.width).toBeLessThan(120);
  const before = (await clear.locator("xpath=preceding-sibling::*[1]").boundingBox())!;
  expect(Math.abs(box.y + box.height / 2 - (before.y + before.height / 2))).toBeLessThan(8);
});

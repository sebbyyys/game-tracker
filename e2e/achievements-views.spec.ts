/**
 * Achievements page views: By game / Grid / Timeline, the shared filter row with chips, keyboard reordering of game groups,
 * and the three recently unlocked cards. Creates 3 made-up games with achievements through the API and removes them
 * afterwards. Needs AUTH_MODE=none, or E2E_PASSWORD.
 */
import { expect, test, type Page } from "@playwright/test";
import { pickOption } from "./select-helpers.ts";

test.use({ viewport: { width: 1440, height: 900 } });

async function signIn(page: Page) {
  await page.goto("./");
  const status = await (await page.request.get("api/auth/status")).json();
  if (status.authMode === "password" && !status.signedIn) {
    test.skip(!process.env.E2E_PASSWORD, "Instance needs a password: set E2E_PASSWORD");
    await page.getByLabel("Username").fill(process.env.E2E_USERNAME ?? "admin");
    await page.getByLabel("Password").fill(process.env.E2E_PASSWORD!);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  }
}

const H = { "x-gt-client": "1" };
let activities: number[] = [];
let titles: string[] = [];
let ids: number[] = [];

test.beforeEach(async ({ page }) => {
  await signIn(page);
  activities = [];
  titles = [];
  ids = [];
  const stamp = Date.now();
  const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
  let k = 0;
  for (const title of [1, 2, 3].map((n) => `Zz e2e ach ${n} ${stamp}`)) {
    const made = await page.request.post("api/games", { headers: H, data: { title } });
    expect(made.ok()).toBeTruthy();
    const g = { id: ((await made.json()) as { result: { id: number } }).result.id, title };
    ids.push(g.id);
    titles.push(g.title);
    const rows = [
      { name: `Views A ${g.id}`, type: "Base", status: "Unlocked", unlockedOn: day(k * 3 + 1), rarityPct: 2.5 },
      { name: `Views B ${g.id}`, type: "DLC", status: "Locked", rarityPct: 40 },
    ];
    k++;
    for (const r of rows) {
      const res = await page.request.post("api/achievements", { headers: H, data: { gameId: g.id, ...r } });
      expect(res.ok()).toBeTruthy();
      activities.push(((await res.json()) as { activityId: number }).activityId);
    }
  }
});

test.afterEach(async ({ page }) => {
  for (const id of activities.reverse()) await page.request.post(`api/activity/${id}/undo`, { headers: H });
  for (const id of ids) await page.request.delete(`api/games/${id}`, { headers: H });
});

const mine = (page: Page) => page.getByRole("checkbox", { name: /^Select Views / });

test("views switch and are remembered", async ({ page }) => {
  await page.goto("achievements?tab=all");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const sw = page.getByRole("group", { name: "View" });
  await expect(sw.getByRole("button", { name: "By game view" })).toHaveAttribute("aria-pressed", "true");

  await sw.getByRole("button", { name: "Grid view" }).click();
  const card = page.locator(".ach-card", { hasText: titles[0] });
  await expect(card).toContainText("1 of 2");
  await expect(card).toContainText("1 rare");
  await expect(card.getByRole("listitem")).toContainText(`Views A ${ids[0]}`);
  expect(await page.evaluate(() => localStorage.getItem("gt.achievements.view"))).toBe('"grid"');

  await sw.getByRole("button", { name: "Timeline view" }).click();
  await expect(page.locator(".ach-tl-month").first()).toBeVisible();
  // Timeline lists unlocked ones only, newest first.
  await expect(page.locator(".ach-tl-item", { hasText: `Views A ${ids[0]}` })).toBeVisible();
  await expect(page.locator(".ach-tl-item", { hasText: `Views B ${ids[0]}` })).toHaveCount(0);
  await expect(page.locator(".ach-rcs")).toHaveCount(0);

  await page.reload();
  await expect(sw.getByRole("button", { name: "Timeline view" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".ach-tl-month").first()).toBeVisible();
});

test("selecting works in the timeline, and the grid has nothing to select", async ({ page }) => {
  await page.goto("achievements?tab=all");
  const sw = page.getByRole("group", { name: "View" });
  await sw.getByRole("button", { name: "Grid view" }).click();
  await expect(page.locator(".ach-card").first()).toBeVisible();
  await expect(page.locator(".ach-cards").getByRole("checkbox")).toHaveCount(0);
  await sw.getByRole("button", { name: "Timeline view" }).click();
  const box = mine(page).first();
  await expect(box).toBeVisible();
  await box.check();
  await expect(page.getByRole("region", { name: "Selected rows" })).toContainText("1 selected");
  await page.getByRole("region", { name: "Selected rows" }).getByRole("button", { name: "Clear" }).click();
});

test("filters combine, show removable chips, and persist", async ({ page }) => {
  await page.goto("achievements?tab=all");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByRole("searchbox", { name: "Search achievements" }).fill("Views ");
  await expect(mine(page)).toHaveCount(6);

  await page.getByRole("group", { name: "Show achievements" }).getByRole("button", { name: /^Unlocked/ }).click();
  await expect(mine(page)).toHaveCount(3);
  await page.getByRole("group", { name: "Show achievements" }).getByRole("button", { name: /^All/ }).click();

  await pickOption(page, page.getByRole("combobox", { name: "Filter by type" }), /^DLC\s*\d+$/); // each choice carries its count
  await expect(mine(page)).toHaveCount(3);
  await expect(page.getByRole("button", { name: "Remove filter DLC" })).toBeVisible();

  await pickOption(page, page.getByRole("combobox", { name: "Filter by game", exact: true }), new RegExp(`^${titles[0]!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\d+$`));
  await expect(mine(page)).toHaveCount(1);
  await expect(page.getByRole("button", { name: `Remove filter ${titles[0]}` })).toBeVisible();

  // Filters are remembered; chips remove one at a time.
  await page.reload();
  await expect(page.getByRole("button", { name: "Remove filter DLC" })).toBeVisible();
  await page.getByRole("button", { name: "Remove filter DLC" }).click();
  await page.getByRole("searchbox", { name: "Search achievements" }).fill("Views ");
  await expect(mine(page)).toHaveCount(2);
  await pickOption(page, page.getByRole("combobox", { name: "Filter by rarity" }), /^Rare/);
  await expect(mine(page)).toHaveCount(1);
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByRole("button", { name: /^Remove filter/ })).toHaveCount(0);
});

test("keyboard reorder of game groups persists across reload", async ({ page }) => {
  await page.goto("achievements?tab=all");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByRole("searchbox", { name: "Search achievements" }).fill("Views ");
  const grips = page.locator(".ach-grip");
  await expect(grips).toHaveCount(3);
  const order = async () => page.locator(".ach-group .ach-gtl .rowlink").allTextContents();
  const before = await order();
  expect(before.sort()).toEqual([...titles].sort());
  const first = (await order())[0]!;
  await grips.first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator(".sr-only[role=status]")).toContainText(`Moved ${first} to position 2 of 3.`);
  expect((await order())[1]).toBe(first);
  await expect(page.locator(".ach-grip:focus")).toHaveAttribute("aria-label", new RegExp(`^Move ${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}, position 2 of 3`));
  const after = await order();
  const stored = JSON.parse((await page.evaluate(() => localStorage.getItem("gt.achievements.order")))!) as number[];
  expect(stored.length).toBeGreaterThanOrEqual(3);

  await page.reload();
  await page.getByRole("searchbox", { name: "Search achievements" }).fill("Views ");
  await expect(page.locator(".ach-group .ach-gtl .rowlink")).toHaveText(after);

  // Another sort hides the grips; "Your order" brings them back.
  await pickOption(page, page.getByRole("combobox", { name: "Sort games by" }), "Title");
  await expect(page.locator(".ach-grip")).toHaveCount(0);
  await pickOption(page, page.getByRole("combobox", { name: "Sort games by" }), "Your order");
  await expect(page.locator(".ach-grip")).toHaveCount(3);
});

test("pointer drag moves a group", async ({ page }, testInfo) => {
  await page.goto("achievements?tab=all");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByRole("searchbox", { name: "Search achievements" }).fill("Views ");
  const names = () => page.locator(".ach-group .ach-gtl .rowlink").allTextContents();
  await expect(page.locator(".ach-grip")).toHaveCount(3);
  await expect(page.locator(".ach-row")).toHaveCount(6);
  await page.waitForTimeout(500); // let the open animation finish so the boxes are final
  const before = await names();
  const from = await page.locator(".ach-grip").first().boundingBox();
  const to = await page.locator(".ach-group").nth(2).boundingBox();
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
  await page.mouse.down();
  await page.mouse.move(to!.x + to!.width / 2, to!.y + to!.height / 2, { steps: 8 });
  await page.waitForTimeout(150);
  await page.screenshot({ path: testInfo.outputPath("drag.png") });
  await page.mouse.up();
  await expect.poll(async () => (await names())[2]).toBe(before[0]);
});

test("recently unlocked shows three cards, newest first, and See all opens the timeline", async ({ page }) => {
  await page.goto("achievements?tab=all");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const cards = page.locator(".ach-rc");
  await expect(cards).toHaveCount(3);
  await expect(cards.first()).toContainText(`Views A ${ids[0]}`);
  await expect(cards.first().locator("time")).toHaveText("yesterday");
  await expect(cards.first().locator("time")).toHaveAttribute("title", /\d{4}$/);
  await expect(cards.first()).toContainText("Rare");
  // Each card keeps its box (icon, art or trophy) so nothing jumps.
  const box = await cards.first().locator(".ach-rc-media").boundingBox();
  expect(box?.width).toBe(72);
  await page.getByRole("button", { name: "See all" }).click();
  await expect(page.locator(".ach-tl-month").first()).toBeVisible();
  await expect(page.getByRole("group", { name: "View" }).getByRole("button", { name: "Timeline view" })).toHaveAttribute("aria-pressed", "true");
});

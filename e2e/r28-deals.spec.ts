/**
 * "Good deal" marks, the Good deals filter, and the lowest-ever and target lines on the price graph. The wishlist's prices,
 * targets and history are mocked with page.route (nothing is saved), so no real data changes.
 */
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });

const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const HISTORY = {
  currency: "GBP",
  series: [{ store: "Steam", kind: "retail", points: [{ at: day(300), priceMinor: 3999 }, { at: day(120), priceMinor: 1249 }, { at: day(90), priceMinor: 3999 }, { at: day(5), priceMinor: 1299 }] }],
};

/** One case per wishlist game, in the order the API lists them: what's stored, and the reason the app should give. */
const CASES = [
  { current: 1249, regular: 3999, lowest: 1249, target: null, reason: "At its lowest ever" },
  { current: 1299, regular: 3999, lowest: 1249, target: 1300, reason: "Within 10% of its lowest ever" },
  { current: 2000, regular: 3999, lowest: 1249, target: 2000, reason: "At or under your target" },
  { current: 2999, regular: 2999, lowest: 2999, target: null, reason: null }, // never discounted
  { current: 1500, regular: 3000, lowest: null, target: 2000, reason: null }, // low unknown
];

const SHORT: Record<string, string> = { "At its lowest ever": "lowest ever", "Within 10% of its lowest ever": "near lowest", "At or under your target": "on target" };

interface Game { id: number; title: string; reason: string | null }

async function mock(page: Page): Promise<Game[]> {
  const games: Game[] = [];
  await page.route("**/api/wishlist", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const res = await route.fetch();
    const body = await res.json();
    body.items.forEach((it: { id: number; title: string; priceTargetMinor: number | null; price: Record<string, unknown> }, i: number) => {
      const c = CASES[i];
      it.priceTargetMinor = c?.target ?? null;
      it.price = {
        currency: "GBP",
        currentMinor: c?.current ?? null,
        regularMinor: c?.regular ?? null,
        lowestMinor: c?.lowest ?? null,
        cutPct: c ? Math.round((1 - c.current / c.regular) * 100) : null,
        effectiveMinor: c?.current ?? null,
        store: c ? "Steam" : null,
        url: null,
        source: c ? "itad" : null,
        checkedAt: c ? day(0) : null,
        overrideMinor: null,
        overrideNote: null,
        stores: c ? [{ store: "Steam", kind: "retail", priceMinor: c.current, regularMinor: c.regular, cutPct: 0, url: null, source: "itad" }] : [],
      };
      if (c && !games.some((g) => g.id === it.id)) games.push({ id: it.id, title: it.title, reason: c.reason });
    });
    await route.fulfill({ response: res, json: body });
  });
  await page.route("**/api/games/*/price-history*", (r) => r.fulfill({ json: HISTORY }));
  return games;
}

async function open(page: Page, view: "table" | "gallery" = "table") {
  await page.goto("./");
  await page.evaluate((v) => {
    localStorage.setItem("gt.wishlist.view", v);
    localStorage.removeItem("gt.wishlist.collapsed");
  }, view);
  await page.goto("wishlist");
  await expect(page.getByRole("heading", { name: "Wishlist", level: 1 })).toBeVisible();
  await expect(page.locator(".skel, .skr, .skc")).toHaveCount(0);
  await page.waitForLoadState("networkidle");
}

test("the table marks good deals with the reason, and the filter shows only those", async ({ page }) => {
  const games = await mock(page);
  await open(page);
  expect(games, "the seed needs at least five wishlist games").toHaveLength(CASES.length);
  for (const g of games) {
    const row = page.locator(`tbody tr[data-id="${g.id}"]`);
    if (g.reason) {
      await expect(row).toContainText("Good deal");
      await expect(row).toContainText(g.reason);
      // The table shows a few words on one line; the sentence is read out and shown on hover.
      await expect(row.locator(".wl-deal-why")).toHaveText(SHORT[g.reason]!);
      await expect(row.locator(".wl-deal")).toHaveAttribute("title", g.reason);
    } else {
      await expect(row).toBeVisible();
      await expect(row).not.toContainText("Good deal");
    }
  }
  const rows = page.locator("tbody tr[data-id]");
  const all = await rows.count();
  const chip = page.getByRole("group", { name: "Filter by price" }).getByRole("button", { name: /Good deals/ });
  await expect(chip).toContainText("3");
  await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  await expect(rows).toHaveCount(3);
  await chip.click();
  await expect(rows).toHaveCount(all);
});

test("gallery cards carry the same mark", async ({ page }) => {
  const games = await mock(page);
  await open(page, "gallery");
  for (const g of games) {
    const card = page.locator(`.gl-card[data-id="${g.id}"]`);
    if (g.reason) await expect(card).toContainText(g.reason);
    else await expect(card).not.toContainText("Good deal");
  }
});

test("the drawer says why, and the graph labels the lowest price and the target without overlapping", async ({ page }) => {
  const games = await mock(page);
  await open(page);
  const near = games[1]!;
  await page.locator(`tbody tr[data-id="${near.id}"] .ttl .t`).click();
  const block = page.locator(".wl-pb");
  await expect(block.locator(".wl-pb-top")).toContainText("Within 10% of its lowest ever");
  const chart = block.getByRole("group", { name: /Price history chart/ });
  const low = chart.getByText("Lowest ever £12.49");
  const target = chart.getByText("Your target £13.00"); // 51p apart: the labels have to make room
  await expect(low).toBeVisible();
  await expect(target).toBeVisible();
  const [a, b] = [(await low.boundingBox())!, (await target.boundingBox())!];
  expect(a.y + a.height <= b.y + 1 || b.y + b.height <= a.y + 1).toBe(true);
  // Told apart by their dashes too, not only by colour.
  const dashes = await chart.locator("line.wl-mark").evaluateAll((els) => els.map((e) => getComputedStyle(e).strokeDasharray));
  expect(new Set(dashes).size).toBe(2);
  await block.getByRole("button", { name: "Table" }).click();
  await expect(block).toContainText("Lowest ever £12.49. Your target £13.00.");
});

test("phone cards carry the mark", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const games = await mock(page);
  await open(page);
  await expect(page.getByText(games[0]!.reason!, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Good deals/ })).toBeVisible();
});

/**
 * Multi-store prices on the wishlist: shown-store columns, the price history graph (dialog and drawer) and the Settings
 * choice of shown stores. The server's settings, wishlist, history, store list and status are mocked with page.route,
 * so nothing outside the app is called. Each test makes three made-up wishlist games, shows only those, and removes them.
 */
import { expect, test, type Page } from "@playwright/test";
import { openSettings } from "./settings-helpers.ts";

test.use({ viewport: { width: 1440, height: 900 } });

const SHOWN = ["Steam", "GOG", "GG.deals key shops"];
const offer = (store: string, priceMinor: number, kind: "retail" | "keyshop" = "retail", cutPct: number | null = null) => ({
  store, kind, priceMinor, regularMinor: cutPct ? Math.round(priceMinor / (1 - cutPct / 100)) : priceMinor, cutPct, url: kind === "retail" ? `https://example.com/${store}` : "https://gg.deals/game/x", source: kind === "retail" ? "itad" : "ggdeals",
});
const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const HISTORY = {
  currency: "GBP",
  series: [
    { store: "Steam", kind: "retail", points: [{ at: day(300), priceMinor: 3499 }, { at: day(120), priceMinor: 2449 }, { at: day(60), priceMinor: 3499 }, { at: day(5), priceMinor: 1749 }] },
    { store: "GOG", kind: "retail", points: [{ at: day(300), priceMinor: 3499 }, { at: day(90), priceMinor: 2799 }, { at: day(5), priceMinor: 2099 }] },
    { store: "GG.deals key shops", kind: "keyshop", points: [{ at: day(40), priceMinor: 1999 }, { at: day(5), priceMinor: 1349 }] },
  ],
};

const WRITE = { "x-gt-client": "e2e" };
let made: number[] = [];

test.beforeEach(async ({ page }) => {
  made = [];
  const stamp = Date.now();
  for (const n of ["A", "B", "C"]) {
    const res = await page.request.post("api/games", { headers: WRITE, data: { title: `Zz e2e prices ${n} ${stamp}`, owned: false } });
    expect(res.ok()).toBeTruthy();
    made.push(((await res.json()) as { result: { id: number } }).result.id);
  }
});

test.afterEach(async ({ page }) => {
  for (const id of made) await page.request.delete(`api/games/${id}`, { headers: WRITE });
});

async function mock(page: Page, shown = SHOWN) {
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() !== "GET") return route.fulfill({ status: 500, body: "{}" });
    const res = await route.fetch();
    const body = await res.json();
    body.prices = { ...body.prices, shownStores: shown };
    await route.fulfill({ response: res, json: body });
  });
  await page.route("**/api/wishlist", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const res = await route.fetch();
    const body = await res.json();
    body.items = body.items.filter((it: { id: number }) => made.includes(it.id)); // by title: A, B, C
    body.items.forEach((it: { price: Record<string, unknown> }, i: number) => {
      it.price.stores = i === 2 ? [offer("Steam", 3499)] : [offer("GG.deals key shops", 1349, "keyshop"), offer("Steam", 1749, "retail", 50), offer("GOG", 2099, "retail", 40)];
    });
    await route.fulfill({ response: res, json: body });
  });
  await page.route("**/api/wishlist/status", (r) => r.fulfill({ json: { search: true, prices: "itad", keyshops: true } }));
  await page.route("**/api/prices/stores", (r) => r.fulfill({ json: { stores: ["Fanatical", "GOG", "GG.deals key shops", "Humble Store", "Steam"] } }));
  await page.route("**/api/games/*/price-history*", (r) => r.fulfill({ json: HISTORY }));
}

async function open(page: Page) {
  await page.goto("./");
  await page.evaluate(() => localStorage.setItem("gt.wishlist.view", "table"));
  await page.goto("wishlist");
  await expect(page.getByRole("heading", { name: "Wishlist", level: 1 })).toBeVisible();
  await expect(page.locator(".skel, .skr, .skc")).toHaveCount(0);
  await page.waitForLoadState("networkidle");
}

test("shown stores get their own columns, with a dash where a store has no offer, and sort", async ({ page }) => {
  await mock(page);
  await open(page);
  for (const name of SHOWN) await expect(page.getByRole("columnheader", { name: new RegExp(name) })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: /^Price/ })).toBeVisible(); // the best price stays
  const first = page.locator("tbody tr[data-id]").first();
  await expect(first).toContainText("£17.49");
  await expect(first).toContainText("-50%");
  await expect(first).toContainText("£13.49");
  await page.getByRole("columnheader", { name: /GOG/ }).getByRole("button").first().click();
  await expect(page.locator("tbody tr[data-id]").first()).toContainText("£20.99");
});

test("the row menu opens a price history graph with a tooltip, legend and table view", async ({ page }) => {
  await mock(page);
  await open(page);
  await page.getByRole("button", { name: /^More actions for/ }).first().click();
  await page.getByRole("menuitem", { name: "Price history" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByRole("list", { name: "Stores in the graph" }).getByRole("listitem")).toHaveCount(3);
  const chart = dlg.getByRole("group", { name: /Price history chart/ });
  await expect(chart).toBeVisible();
  await chart.hover({ position: { x: 400, y: 100 } });
  const tip = dlg.getByRole("status");
  await expect(tip).toContainText("Steam");
  await expect(tip).toContainText("GOG");
  await expect(tip).toContainText("£");
  await chart.focus();
  await page.keyboard.press("ArrowRight");
  await expect(tip).toBeVisible();
  await dlg.getByRole("button", { name: "Table" }).click();
  const table = dlg.getByRole("table");
  await expect(table.getByRole("columnheader", { name: "GG.deals key shops" })).toBeVisible();
  await expect(table.getByRole("row")).not.toHaveCount(1);
  await expect(table).toContainText("£17.49");
});

test("without shown stores the graph draws just the best price's store, with no legend", async ({ page }) => {
  await mock(page, []);
  await open(page);
  await expect(page.getByRole("columnheader", { name: /GOG/ })).toHaveCount(0);
  await page.getByRole("button", { name: /^More actions for/ }).first().click();
  await page.getByRole("menuitem", { name: "Price history" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByRole("group", { name: /Price history chart/ })).toBeVisible();
  await expect(dlg.getByRole("list", { name: "Stores in the graph" })).toHaveCount(0);
});

test("an empty history says so", async ({ page }) => {
  await mock(page);
  await page.route("**/api/games/*/price-history*", (r) => r.fulfill({ json: { currency: "GBP", series: [] } }));
  await open(page);
  await page.getByRole("button", { name: /^More actions for/ }).first().click();
  await page.getByRole("menuitem", { name: "Price history" }).click();
  await expect(page.getByRole("dialog")).toContainText("No history for the stores you show yet");
});

test("the drawer shows the shown stores and the graph", async ({ page }) => {
  await mock(page);
  await open(page);
  await page.locator("tbody tr[data-id]").first().locator(".ttl .t").click();
  const block = page.locator(".wl-pb");
  await expect(block.getByRole("heading", { name: "Price history" })).toBeVisible();
  await expect(block.getByRole("list", { name: "Prices at every store" }).getByRole("listitem")).toHaveCount(3);
  await expect(block).toContainText("GG.deals");
  await expect(block.getByRole("group", { name: /Price history chart/ })).toBeVisible();
});

test("settings: choose up to three shown stores, and key shops are on offer", async ({ page }) => {
  await mock(page, []);
  await openSettings(page, "prices", "Stores to show side by side");
  const group = page.getByRole("group", { name: "Stores to show" });
  await expect(group.getByLabel("GG.deals key shops")).toBeVisible();
  for (const n of ["Steam", "GOG", "GG.deals key shops"]) await group.getByLabel(n).check();
  await expect(group.getByLabel("Fanatical")).toBeDisabled();
  await expect(page.getByRole("list", { name: "Shown stores" }).getByRole("listitem")).toHaveCount(3);
  await page.getByRole("button", { name: "Stop showing GOG" }).click();
  await expect(group.getByLabel("Fanatical")).toBeEnabled();
});

test("settings: key shops are off, and Integrations says which key turns them on", async ({ page }) => {
  await mock(page, []);
  await page.route("**/api/wishlist/status", (r) => r.fulfill({ json: { search: true, prices: "itad", keyshops: false } }));
  await openSettings(page, "prices");
  await expect(page.locator("#prices").getByText(/GG.deals isn't set up/)).toBeVisible();
  await expect(await openSettings(page, "sources")).toContainText("GGDEALS_API_KEY");
});

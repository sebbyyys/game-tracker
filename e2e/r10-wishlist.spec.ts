/**
 * Round 10, wishlist: sections for released and unreleased games, decade groups and filter, "Not out yet", one price on the card,
 * every store's price in the drawer and in an expanded table row, and the GG.deals key-shop line.
 * The wishlist and status endpoints are mocked with page.route (nothing is saved, nothing outside the app is called).
 */
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });

const NEXT = new Date().getFullYear() + 1;
const offer = (store: string, priceMinor: number, kind: "retail" | "keyshop" = "retail", cutPct: number | null = null, source: "itad" | "ggdeals" = kind === "retail" ? "itad" : "ggdeals") => ({
  store,
  kind,
  priceMinor,
  regularMinor: cutPct ? Math.round(priceMinor / (1 - cutPct / 100)) : priceMinor,
  cutPct,
  url: kind === "retail" || source === "itad" ? `https://example.com/${encodeURIComponent(store)}` : "https://gg.deals/game/x",
  source,
});
const MANY = [offer("Steam", 1749, "retail", 50), offer("GOG", 2099, "retail", 40), offer("CDKeys", 1399, "keyshop", null, "itad"), offer("GG.deals key shops", 1249, "keyshop")];

type Patch = { year?: number | null; releaseDate?: string | null; none?: boolean; stores?: ReturnType<typeof offer>[] };
/** By game id (the dev data's wishlist): unreleased ones lose their price, a few get several stores. */
const PATCH: Record<number, Patch> = {
  91: { year: NEXT, releaseDate: `${NEXT}-03-27`, none: true }, // coming soon, exact date
  7: { year: new Date().getFullYear(), releaseDate: null, none: true }, // this year, no date, no price: coming soon
  105: { year: null, releaseDate: null, none: true }, // no year: coming soon, decade unknown
  115: { year: 2025, releaseDate: "2025-09-25", stores: MANY },
  109: { year: 2008, releaseDate: null },
  117: { year: 2010, releaseDate: null },
};

async function mock(page: Page, keyshops = true) {
  await page.route("**/api/wishlist", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const res = await route.fetch();
    const body = await res.json();
    for (const it of body.items as { id: number; year: number | null; releaseDate: string | null; price: Record<string, unknown> }[]) {
      const p = PATCH[it.id];
      it.releaseDate = null;
      if (!p) continue;
      if (p.year !== undefined) it.year = p.year;
      if (p.releaseDate !== undefined) it.releaseDate = p.releaseDate;
      if (p.none) Object.assign(it.price, { currentMinor: null, regularMinor: null, lowestMinor: null, cutPct: null, store: null, url: null, source: null, effectiveMinor: null, overrideMinor: null, stores: [], checkedAt: null });
      if (p.stores) Object.assign(it.price, { currentMinor: 1249, effectiveMinor: 1249, regularMinor: 3499, cutPct: 64, lowestMinor: 1249, store: "Steam", url: "https://example.com/Steam", source: "itad", stores: p.stores, checkedAt: new Date().toISOString() });
    }
    await route.fulfill({ response: res, json: body });
  });
  await page.route("**/api/wishlist/status", (r) => r.fulfill({ json: { search: true, prices: "itad", keyshops } }));
}

async function open(page: Page, view: "table" | "gallery" = "table", group?: string) {
  await page.goto("./");
  await page.evaluate(([v, g]) => {
    localStorage.setItem("gt.wishlist.view", v!);
    localStorage.removeItem("gt.wishlist.collapsed");
    if (g) localStorage.setItem("gt.wishlist.group", g);
    else localStorage.removeItem("gt.wishlist.group");
  }, [view, group]);
  await page.goto("wishlist");
  await expect(page.getByRole("heading", { name: "Wishlist", level: 1 })).toBeVisible();
  await expect(page.locator(".skel, .skr, .skc")).toHaveCount(0);
  await page.waitForLoadState("networkidle");
}

const heads = (page: Page) => page.locator("button.grp-btn");
const rows = (page: Page) => page.locator("table.sheet tbody tr[data-id]");

test("groups into Out now and Coming soon with counts, and a section collapses", async ({ page }) => {
  await mock(page);
  await open(page);
  await expect(heads(page)).toHaveCount(2);
  await expect(heads(page).nth(0)).toContainText("Out now");
  await expect(heads(page).nth(1)).toContainText("Coming soon");
  await expect(heads(page).nth(1).locator(".grp-n")).toHaveText("3");
  await expect(heads(page).nth(0).locator(".grp-n")).toHaveText("11");
  // The three unreleased games sit in the last section: one exact future date, one this year with no date, one with no year at all.
  const total = await rows(page).count();
  expect(total).toBe(14);
  await heads(page).nth(1).click();
  await expect(rows(page)).toHaveCount(11);
  await expect(heads(page).nth(1)).toHaveAttribute("aria-expanded", "false");
  await page.reload();
  await expect(rows(page)).toHaveCount(11); // remembered
  await heads(page).nth(1).click();
  await expect(rows(page)).toHaveCount(14);
});

test("sorting applies inside each section", async ({ page }) => {
  await mock(page);
  await open(page);
  await page.getByRole("button", { name: /^Released/ }).click();
  const years = () => rows(page).evaluateAll((trs) => trs.map((tr) => Number(tr.querySelector("td.n")?.textContent)));
  // Out now first (11 rows, sorted by year), then the 3 coming soon rows, which are sorted on their own.
  await expect.poll(async () => { const y = (await years()).slice(0, 11); return y.every((v, i) => i === 0 || v >= y[i - 1]!) || y.every((v, i) => i === 0 || v <= y[i - 1]!); }).toBe(true);
  expect((await years()).length).toBe(14);
});

test("groups by decade, newest first with Unknown last, and None turns grouping off", async ({ page }) => {
  await mock(page);
  await open(page);
  await page.getByRole("button", { name: "Decade", exact: true }).click();
  const names = await heads(page).locator(".grp-t").allTextContents();
  expect(names[0]).toBe(`${Math.floor(NEXT / 10) * 10}s`);
  expect(names).toContain("2010s");
  expect(names).toContain("2000s");
  expect(names.at(-1)).toBe("Release year unknown");
  await page.getByRole("button", { name: "None", exact: true }).click();
  await expect(heads(page)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(14);
  await page.reload();
  await expect(page.getByRole("button", { name: "None", exact: true })).toHaveAttribute("aria-pressed", "true");
});

test("the decade filter narrows the list", async ({ page }) => {
  await mock(page);
  await open(page, "table", "none");
  const chips = page.getByRole("group", { name: "Filter by decade" });
  await chips.getByRole("button", { name: /^2010s/ }).click();
  await expect(rows(page)).toHaveCount(2); // Red Dead Redemption (2010) and Remnant: From the Ashes (2019)
  await expect(page.locator("table.sheet tbody tr[data-id] .ttl .t").first()).toBeVisible();
  await chips.getByRole("button", { name: "All" }).click();
  await expect(rows(page)).toHaveCount(14);
});

test("games that aren't out say Not out yet and aren't counted as unchecked", async ({ page }) => {
  await mock(page);
  await open(page, "table", "none");
  await expect(page.getByText("Not out yet", { exact: true })).toHaveCount(3);
  await expect(page.getByText("Not checked yet")).toHaveCount(0);
  await expect(page.locator(".wl-sum")).not.toContainText("not priced yet");
  await expect(page.locator(".status")).toContainText("3 not out yet");
});

test("a gallery card shows one price, and sections work there too", async ({ page }) => {
  await mock(page);
  await open(page, "gallery");
  await expect(heads(page)).toHaveCount(2);
  const card = page.locator('.gl-card[data-id="115"]');
  await expect(card.locator(".wl-price")).toHaveCount(1);
  await expect(card.locator(".wl-price")).toHaveText("£12.49");
  await expect(card.locator(".wl-cut")).toBeVisible();
  await expect(card.locator(".wl-gstore")).toHaveText("Steam");
  await expect(card.locator(".wl-shownoffer")).toHaveCount(0);
  await expect(page.locator('.gl-card[data-id="91"]')).toContainText("Not out yet");
  await heads(page).nth(0).click();
  await expect(page.locator(".gl-card")).toHaveCount(3);
});

test("the drawer lists every store, the key-shop line and a compare link", async ({ page }) => {
  await mock(page);
  await open(page, "table", "none");
  await page.locator('tr[data-id="115"] .ttl .t').click();
  const list = page.getByRole("list", { name: "Prices at every store" });
  await expect(list.getByRole("listitem")).toHaveCount(4);
  await expect(list).toContainText("Steam");
  await expect(list).toContainText("GOG");
  await expect(list).toContainText("CDKeys");
  const gg = list.getByRole("listitem").filter({ hasText: "Cheapest key shop (via GG.deals)" });
  await expect(gg).toContainText("£12.49");
  await expect(gg.getByRole("link", { name: /Compare key shops/ })).toHaveAttribute("href", /^https:\/\/gg\.deals\//);
  await expect(list.getByRole("link", { name: /at Steam/ })).toHaveAttribute("href", /example\.com/);
});

test("without a GG.deals key the drawer says how to add one", async ({ page }) => {
  await mock(page, false);
  await open(page, "table", "none");
  await page.locator('tr[data-id="109"] .ttl .t').click();
  const hint = page.locator(".wl-pb .wl-sl-hint");
  await expect(hint).toContainText("Add a GG.deals key to see key-shop prices");
  await expect(hint.getByRole("link", { name: "Add a GG.deals key" })).toHaveAttribute("href", /\/settings#sources$/);
});

test("a table row expands to list every store", async ({ page }) => {
  await mock(page);
  await open(page, "table", "none");
  const btn = page.getByRole("button", { name: "Show every store price for Hades II" });
  await expect(btn).toHaveAttribute("aria-expanded", "false");
  await btn.click();
  await expect(btn).toHaveAttribute("aria-expanded", "true");
  const sub = page.locator("tr.xrow");
  await expect(sub).toHaveCount(1);
  await expect(sub.getByRole("list", { name: "Prices at every store" }).getByRole("listitem")).toHaveCount(4);
  await expect(sub).toContainText("Cheapest key shop (via GG.deals)");
  await btn.click();
  await expect(sub).toHaveCount(0);
});

/**
 * Round 10 and 11, wishlist: four release sections (Out now, Early access, Date announced, Coming soon), decade groups and filter, "Not out yet", one price on the card,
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

type Patch = { year?: number | null; releaseDate?: string | null; releaseNote?: string | null; earlyAccess?: boolean; none?: boolean; stores?: ReturnType<typeof offer>[] };
/** By game id (the dev data's wishlist): unreleased ones lose their price, a few get several stores. */
const PATCH: Record<number, Patch> = {
  91: { year: NEXT, releaseDate: `${NEXT}-03-27`, none: true }, // date announced
  66: { year: NEXT, releaseDate: `${NEXT}-01-15`, none: true }, // date announced, sooner than 91
  7: { year: NEXT, releaseDate: null, releaseNote: `Q2 ${NEXT}`, none: true }, // only a quarter: coming soon
  105: { year: null, releaseDate: null, releaseNote: "To be announced", none: true }, // no year: coming soon, decade unknown
  96: { year: new Date().getFullYear(), releaseDate: null, earlyAccess: true }, // early access, priced like any other game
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
      Object.assign(it, { releaseNote: null, earlyAccess: null });
      if (!p) continue;
      if (p.releaseNote !== undefined) Object.assign(it, { releaseNote: p.releaseNote });
      if (p.earlyAccess !== undefined) Object.assign(it, { earlyAccess: p.earlyAccess });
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

test("groups into four release sections with counts, and a section collapses", async ({ page }) => {
  await mock(page);
  await open(page);
  await expect(heads(page)).toHaveCount(4);
  const names = await heads(page).locator(".grp-t").allTextContents();
  expect(names).toEqual(["Out now", "Early access", "Date announced", "Coming soon"]);
  const counts = await heads(page).locator(".grp-n").allTextContents();
  expect(counts).toEqual(["9", "1", "2", "2"]);
  expect(await rows(page).count()).toBe(14);
  await heads(page).nth(3).click();
  await expect(rows(page)).toHaveCount(12);
  await expect(heads(page).nth(3)).toHaveAttribute("aria-expanded", "false");
  await page.reload();
  await expect(rows(page)).toHaveCount(12); // remembered
  await heads(page).nth(3).click();
  await expect(rows(page)).toHaveCount(14);
});

test("an empty section is hidden", async ({ page }) => {
  await page.route("**/api/wishlist", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const res = await route.fetch();
    const body = await res.json();
    for (const it of body.items as Record<string, unknown>[]) Object.assign(it, { releaseDate: null, releaseNote: null, earlyAccess: null });
    await route.fulfill({ response: res, json: body });
  });
  await open(page);
  await expect(heads(page).locator(".grp-t")).toHaveText(["Out now"]);
});

test("Date announced shows the date and how far away, soonest first; Coming soon shows the note", async ({ page }) => {
  await mock(page);
  await open(page);
  const cells = (id: number) => page.locator(`tr[data-id="${id}"] td.n`).first();
  await expect(cells(66)).toContainText(`15 Jan ${NEXT}`);
  await expect(cells(66)).toContainText(/in \d+ (days|weeks|months|years)|tomorrow|today/);
  await expect(cells(7)).toHaveText(`Q2 ${NEXT}`);
  await expect(cells(105)).toHaveText("TBA");
  await expect(cells(96)).toHaveText(String(new Date().getFullYear()));
  // Default sort: the soonest announced date comes first inside its section.
  const ids = await rows(page).evaluateAll((trs) => trs.map((tr) => Number(tr.getAttribute("data-id"))));
  expect(ids.indexOf(66)).toBeLessThan(ids.indexOf(91));
  expect(ids.indexOf(66)).toBe(ids.indexOf(96) + 1);
  // An explicit sort by another column wins: sorting by title descending still keeps sections, ordered by that column.
  await page.getByRole("button", { name: /^Released/ }).click();
  await expect(page.locator("button.grp-btn")).toHaveCount(4);
});

test("early access games are priced, not Not out yet", async ({ page }) => {
  await mock(page);
  await open(page, "table", "none");
  await expect(page.locator('tr[data-id="96"]')).not.toContainText("Not out yet");
  await expect(page.locator('tr[data-id="96"] .wl-price')).toBeVisible();
});

test("sorting applies inside each section", async ({ page }) => {
  await mock(page);
  await open(page);
  await page.getByRole("button", { name: /^Released/ }).click();
  const years = () => rows(page).evaluateAll((trs) => trs.map((tr) => Number(tr.querySelector("td.n")?.textContent?.slice(0, 4))));
  // Out now first (9 rows, sorted by release), then the other sections, which are sorted on their own.
  await expect.poll(async () => { const y = (await years()).slice(0, 9); return y.every((v, i) => i === 0 || v >= y[i - 1]!) || y.every((v, i) => i === 0 || v <= y[i - 1]!); }).toBe(true);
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
  await expect(page.getByText("Not out yet", { exact: true })).toHaveCount(4);
  await expect(page.getByText("Not checked yet")).toHaveCount(0);
  await expect(page.locator(".wl-sum")).not.toContainText("not priced yet");
  await expect(page.locator(".status")).toContainText("4 not out yet");
});

test("a gallery card shows one price, and sections work there too", async ({ page }) => {
  await mock(page);
  await open(page, "gallery");
  await expect(heads(page)).toHaveCount(4);
  const card = page.locator('.gl-card[data-id="115"]');
  await expect(card.locator(".wl-price")).toHaveCount(1);
  await expect(card.locator(".wl-price")).toHaveText("£12.49");
  await expect(card.locator(".wl-cut")).toBeVisible();
  await expect(card.locator(".wl-gstore")).toHaveText("Steam");
  await expect(card.locator(".wl-shownoffer")).toHaveCount(0);
  await expect(page.locator('.gl-card[data-id="91"]')).toContainText("Not out yet");
  await expect(page.locator('.gl-card[data-id="91"]')).toContainText(`27 Mar ${NEXT}`);
  await expect(page.locator('.gl-card[data-id="7"]')).toContainText(`Q2 ${NEXT}`);
  await expect(page.locator('.gl-card[data-id="105"]')).toContainText("TBA");
  await heads(page).nth(0).click();
  await expect(page.locator(".gl-card")).toHaveCount(5);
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

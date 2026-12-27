/**
 * Round 4 wave 3: price alert targets, GG.deals link, the notifications bell and settings, and the Coming soon card.
 * Every new endpoint is mocked with page.route, so nothing is changed. Needs AUTH_MODE=none, or E2E_PASSWORD.
 */
import { expect, test, type Page } from "@playwright/test";
import { openSettings } from "./settings-helpers.ts";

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

type Item = { id: number; title: string; steamAppId: number | null; priceTargetMinor?: number | null; price: Record<string, unknown> };

// A mocked request still on its way when a test ends is not a failure.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

/** Wishlist with two priced games: the first at 12.49 (target 15.00 = met), the second at 30.00 (no target). PATCHes are recorded, not sent. */
async function mockWishlist(page: Page, patches: unknown[]) {
  const targets = new Map<number, number | null>();
  let ids: number[] = [];
  await page.route("**/api/wishlist", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const res = await route.fetch();
    const body = await res.json();
    (body.items as Item[]).forEach((it, i) => {
      if (i < 2) {
        const m = i === 0 ? 1249 : 3000;
        Object.assign(it.price, { currentMinor: m, effectiveMinor: m, regularMinor: m, overrideMinor: null, currency: "GBP", store: "Steam", url: "https://store.steampowered.com/app/1", stores: [{ store: "GG.deals key shops", kind: "keyshop", priceMinor: 999, regularMinor: 999, cutPct: null, url: "https://gg.deals/x", source: "ggdeals" }] });
        if (i === 0) it.steamAppId = 620;
        if (i === 1) it.steamAppId = null;
      }
      it.priceTargetMinor = targets.has(it.id) ? targets.get(it.id)! : i === 0 ? 1500 : null;
    });
    ids = (body.items as Item[]).map((x) => x.id);
    await route.fulfill({ response: res, json: body });
  });
  await page.route(/\/api\/games\/\d+$/, async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    const body = route.request().postDataJSON();
    patches.push(body);
    const id = Number(new URL(route.request().url()).pathname.split("/").pop());
    if ("priceTargetMinor" in body) targets.set(id, body.priceTargetMinor);
    await route.fulfill({ json: { result: { id }, activityId: 4242 } });
  });
  await page.route("**/api/wishlist/status", (r) => r.fulfill({ json: { search: true, prices: "itad", keyshops: true } }));
  await page.route("**/api/games/*/price-history*", (r) => r.fulfill({ json: { currency: "GBP", series: [] } }));
  await page.route("**/api/notifications*", (r) => r.fulfill({ json: { items: [], unread: 0 } }));
  return { ids: () => ids };
}

async function openWishlist(page: Page) {
  await page.goto("./");
  await page.evaluate(() => localStorage.setItem("gt.wishlist.view", "table"));
  await page.goto("wishlist");
  await expect(page.getByRole("heading", { name: "Wishlist", level: 1 })).toBeVisible();
  await expect(page.locator(".skel, .skr, .skc")).toHaveCount(0);
  await page.waitForLoadState("networkidle");
}

test("price target: marker at or below target, set and clear from the drawer and GG.deals link", async ({ page }) => {
  await signIn(page);
  const patches: unknown[] = [];
  const m = await mockWishlist(page, patches);
  await openWishlist(page);
  const rows = page.locator("tbody tr[data-id]");
  await expect(rows.first().getByText("Target met")).toBeVisible();
  await expect(rows.nth(1).getByText("Target met")).toHaveCount(0);

  const first = m.ids()[0]!;
  await page.goto(`wishlist?game=${first}`);
  const drawer = page.getByRole("dialog").or(page.locator("aside.dw, .dw")).first();
  await expect(page.getByText("Alert below").first()).toBeVisible();
  await expect(page.getByText("£15.00").first()).toBeVisible();
  const gg = page.getByRole("link", { name: /Compare key shops/ }).first();
  await expect(gg).toHaveAttribute("href", "https://gg.deals/x"); // the GG.deals page the API returned for the game
  await expect(gg).toHaveAttribute("rel", "noopener noreferrer");
  await expect(page.getByRole("link", { name: /Loaded/ })).toHaveCount(0);
  void drawer;

  await page.getByRole("button", { name: /^Clear price alert for/ }).click();
  await expect(page.getByText(/Cleared the price alert for/)).toBeVisible();
  await expect.poll(() => patches.at(-1)).toEqual({ priceTargetMinor: null });
  await expect(page.getByRole("button", { name: "Undo" }).first()).toBeVisible();

  await page.getByLabel("Alert me below").fill("£14,50");
  await page.getByRole("button", { name: "Set alert" }).click();
  await expect.poll(() => patches.at(-1)).toEqual({ priceTargetMinor: 1450 });
  await expect(page.getByText("Alert below").first()).toBeVisible();
  await expect(page.getByText("£14.50").first()).toBeVisible();
});

test("wishlist row menu: price alert and key shop links", async ({ page }) => {
  await signIn(page);
  const patches: unknown[] = [];
  await mockWishlist(page, patches);
  await openWishlist(page);
  await page.getByRole("button", { name: /^More actions for/ }).nth(1).click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: /Loaded/ })).toHaveCount(0);
  await expect(menu.getByRole("menuitem", { name: "Compare key shops on GG.deals" })).toHaveAttribute("href", /^https:\/\/gg\.deals\/search\/\?title=/);
  await menu.getByRole("menuitem", { name: "Set price alert" }).click();
  const dlg = page.getByRole("dialog", { name: "Price alert" });
  await dlg.getByLabel("Alert me below").fill("20");
  await dlg.getByRole("button", { name: "Set alert" }).click();
  await expect.poll(() => patches.at(-1)).toEqual({ priceTargetMinor: 2000 });
});

function notificationMocks(page: Page) {
  const items = [
    { id: 1, kind: "price_drop", gameId: 5, title: "Hades II is £12.49", body: "Below your £15.00 target at Steam.", url: "/wishlist", createdAt: new Date(Date.now() - 3_600_000).toISOString(), readAt: null, channels: [] },
    { id: 2, kind: "release", gameId: 6, title: "Silksong is out today", body: "It's in your Wishlist.", url: "https://store.steampowered.com/app/1030300", createdAt: new Date(Date.now() - 86_400_000 * 2).toISOString(), readAt: null, channels: [] },
    { id: 3, kind: "test", gameId: null, title: "Test notification", body: "If you can read this, notifications reach you.", url: null, createdAt: new Date(Date.now() - 86_400_000 * 9).toISOString(), readAt: new Date().toISOString(), channels: [] },
  ];
  const calls: string[] = [];
  return page.route("**/api/notifications**", async (route) => {
    const u = new URL(route.request().url());
    const p = u.pathname;
    const unread = () => items.filter((n) => !n.readAt).length;
    if (p.endsWith("/channels")) return route.fulfill({ json: { ntfy: true, discord: false } });
    if (p.endsWith("/test")) {
      calls.push("test");
      return route.fulfill({ json: { result: { id: 9, sent: ["ntfy"], failed: [] }, activityId: null } });
    }
    if (p.endsWith("/read-all")) {
      calls.push("read-all");
      items.forEach((n) => (n.readAt ??= new Date().toISOString()));
      return route.fulfill({ json: { result: { count: 2 }, activityId: null } });
    }
    const one = p.match(/notifications\/(\d+)\/read$/);
    if (one) {
      calls.push(`read ${one[1]}`);
      const n = items.find((x) => x.id === Number(one[1]))!;
      n.readAt ??= new Date().toISOString();
      return route.fulfill({ json: { result: n, activityId: null } });
    }
    const only = u.searchParams.get("unread") === "1";
    return route.fulfill({ json: { items: only ? items.filter((n) => !n.readAt) : items, unread: unread() } });
  }).then(() => calls);
}

test("bell: unread badge, panel, open one, mark all as read", async ({ page }) => {
  await signIn(page);
  const calls = await notificationMocks(page);
  await page.goto("./");
  const bell = page.getByRole("button", { name: "Notifications, 2 unread" });
  await expect(bell).toBeVisible();

  await bell.click();
  const panel = page.getByRole("menu", { name: "Notifications" });
  await expect(panel.getByText("Hades II is £12.49")).toBeVisible();
  await expect(panel.getByText("Below your £15.00 target at Steam.")).toBeVisible();
  await expect(panel.getByText("1 hr ago")).toBeVisible();

  // By keyboard: Playwright's scroll-into-view scrolls the page, and the shared menu closes on any page scroll.
  await panel.getByRole("button", { name: /Hades II is £12.49/ }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/wishlist/);
  await expect.poll(() => calls).toContain("read 1"); // the click sends the request and the route handler records it a moment later
  await expect(page.getByRole("button", { name: "Notifications, 1 unread" })).toBeVisible();

  await page.getByRole("button", { name: "Notifications, 1 unread" }).click();
  await page.getByRole("menu", { name: "Notifications" }).getByRole("button", { name: "Mark all as read" }).focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => calls).toContain("read-all");
  await expect(page.getByRole("button", { name: "Notifications", exact: true })).toBeVisible();
});

test("settings: notification channels, send a test, key shop switch", async ({ page }) => {
  await signIn(page);
  await notificationMocks(page);
  let put: unknown = null;
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() === "PUT") {
      put = route.request().postDataJSON();
      return route.fulfill({ json: { result: {}, activityId: 77 } });
    }
    return route.fallback();
  });
  // Setup keys are listed once, under Lookups and prices.
  await expect(await openSettings(page, "sources")).toContainText("DISCORD_WEBHOOK_URL");
  const sec = await openSettings(page, "notifications");
  await expect(sec.getByRole("heading", { name: "Notifications" })).toBeVisible();
  await expect(sec.getByText("Price drops, release days, stale games and the weekly digest are always listed under the bell")).toBeVisible();
  await expect(sec.getByText("ntfy: On")).toBeVisible();
  await expect(sec.getByText("Discord: Off")).toBeVisible();
  await expect(sec.getByText("NTFY_URL")).toHaveCount(0);
  await sec.getByRole("button", { name: "Send a test", exact: true }).click();
  await expect(page.getByText("Test sent to the bell and ntfy.")).toBeVisible();
  await sec.getByRole("switch", { name: "Count key shops for price alerts" }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect.poll(() => put).toMatchObject({ prices: { alertKeyshops: expect.any(Boolean) } });
});

test("coming soon card and the drawer countdown", async ({ page }) => {
  await signIn(page);
  const games = (await (await page.request.get("api/games")).json()) as { id: number; title: string }[];
  const iso = (days: number) => new Date(Date.now() + days * 86_400_000 - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  await page.route("**/api/releases/upcoming", (r) =>
    r.fulfill({
      json: {
        items: [
          { gameId: games[0]!.id, title: games[0]!.title, releaseDate: iso(23), releaseYear: null, owned: false, status: "backlog" },
          { gameId: games[1]!.id, title: games[1]!.title, releaseDate: null, releaseYear: 2027, owned: true, status: "backlog" },
        ],
      },
    }),
  );
  await page.route(new RegExp(`/api/games/${games[0]!.id}$`), async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const res = await route.fetch();
    const body = await res.json();
    body.game.releaseDate = iso(23);
    await route.fulfill({ response: res, json: body });
  });
  await page.goto("./");
  const card = page.getByRole("region", { name: "Coming soon" });
  await expect(card).toBeVisible();
  // Classic shows the soonest as one line; the others wait behind "Show all".
  await card.getByRole("button", { name: /^Show all/ }).click();
  await expect(card.getByText("in 23 days")).toBeVisible();
  await expect(card.getByText("date not announced")).toBeVisible();
  await expect(card.getByText("On your wishlist")).toBeVisible();
  await expect(card.getByText("In your backlog")).toBeVisible();
  await card.getByRole("button", { name: games[0]!.title }).click();
  await expect(page.getByText(/^Out \d+ \w+ \d{4}, in 23 days$/)).toBeVisible();
});

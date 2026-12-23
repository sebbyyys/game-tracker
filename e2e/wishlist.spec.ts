/**
 * The Wishlist tab against a live instance: the list, adding through search (IGDB mocked), a manual price (set, then undone),
 * the "search isn't set up" state, the gallery and the phone layout. Outside sources are mocked with page.route; the
 * wishlist itself is the real GET /api/wishlist. Every change is undone. Needs AUTH_MODE=none, or E2E_PASSWORD.
 */
import { expect, test, type Page } from "@playwright/test";
import { pickOption } from "./select-helpers.ts";

// The table fits without sideways scrolling at 1440 wide, so the row menu button is on screen (scrolling a menu open closes it).
test.use({ viewport: { width: 1440, height: 900 } });

const WRITE = { "content-type": "application/json", "x-gt-client": "e2e" };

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

function collectErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text());
  });
  page.on("request", (r) => {
    const host = new URL(r.url()).hostname;
    if (host !== "127.0.0.1" && host !== "localhost") errors.push(`left the app: ${r.url()}`);
  });
  return errors;
}

interface Item { id: number; title: string; price: { overrideMinor: number | null } }
const wishlist = async (page: Page) => ((await (await page.request.get("api/wishlist")).json()) as { items: Item[] }).items;
const counts = async (page: Page) => (await (await page.request.get("api/counts")).json()) as { backlog: number; playing: number; completed: number };
const row = (page: Page, title: string) => page.locator("tbody tr", { has: page.getByText(title, { exact: true }) });
const searchBox = (page: Page) => page.getByRole("combobox", { name: "Search for a game to add" });

/** A made-up wishlist game (not owned) whose title sorts first. The caller deletes it. */
async function wished(page: Page, name: string) {
  const title = `AAA e2e ${name} ${Date.now()}`;
  const res = await page.request.post("api/games", { headers: WRITE, data: { title, owned: false } });
  expect(res.ok()).toBeTruthy();
  return { id: ((await res.json()) as { result: { id: number } }).result.id, title };
}

/** Open the wishlist with a known view. */
async function open(page: Page, view: "table" | "gallery" = "table") {
  await signIn(page);
  await page.evaluate((v) => localStorage.setItem("gt.wishlist.view", v), view);
  await page.goto("wishlist");
  await expect(page.getByRole("heading", { name: "Wishlist", level: 1 })).toBeVisible();
  // Let the skeleton give way to the real rows before anything is clicked (a layout shift mid-click would close a menu).
  await expect(page.locator(".skel, .skr, .skc")).toHaveCount(0);
  await page.waitForLoadState("networkidle");
}

test("nav reaches the wishlist and lists every wishlist game", async ({ page }) => {
  const errors = collectErrors(page);
  await signIn(page);
  const items = await wishlist(page);
  expect(items.length).toBeGreaterThan(0);

  const link = page.locator("aside").getByRole("link", { name: /^Wishlist/ });
  await expect(link.locator(".cnt")).toHaveText(String(items.length));
  await link.click();
  await expect(page).toHaveURL(/\/wishlist$/);
  await expect(page.getByRole("heading", { name: "Wishlist", level: 1 })).toBeVisible();
  await expect(page.locator("tbody tr[data-id]")).toHaveCount(items.length);
  await expect(page.getByText(`${items.length} games`).first()).toBeVisible();
  await expect(page.getByRole("columnheader", { name: /Price/ })).toBeVisible();

  // The search palette's "Add game" opens the Add game editor; on the Wishlist page it starts on Wishlist.
  await page.getByRole("combobox", { name: "Search for a game to add" }).waitFor();
  await page.getByRole("button", { name: "Add game", exact: true }).first().click();
  const addSheet = page.getByRole("dialog", { name: "Add game" });
  await expect(addSheet.getByRole("button", { name: "Wishlist", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(addSheet).toBeHidden();
  await page.goto("backlog");
  await expect(page.getByRole("heading", { name: "Backlog", level: 1 })).toBeVisible();
  await page.locator("aside").getByRole("button", { name: /^Search/ }).click();
  await page.getByRole("combobox", { name: "Search", exact: true }).fill("add game");
  await page.getByRole("option", { name: "Add game", exact: true }).click();
  await expect(addSheet).toBeVisible();
  await page.keyboard.press("Escape");

  // A wishlist game's drawer carries its price.
  await page.goto(`wishlist?game=${items[0]!.id}`);
  const drawer = page.getByRole("dialog", { name: items[0]!.title });
  await expect(drawer.getByRole("heading", { name: "Price", exact: true })).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Edit price" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("add through a mocked search, then undo", async ({ page }) => {
  const errors = collectErrors(page);
  const title = `Zz e2e wishlist ${Date.now()}`;
  await page.route("**/api/wishlist/search**", (r) =>
    r.fulfill({ json: { results: [{ igdbId: 987654321, title, year: 2020, platforms: ["PC", "Switch"], genres: [], coverImageId: null, alreadyInTracker: null }, { igdbId: 987654322, title: `${title} 2`, year: 2021, platforms: [], genres: [], coverImageId: null, alreadyInTracker: { gameId: 1, status: "backlog", owned: true } }] } }),
  );
  // Adding by IGDB id would call IGDB from the server, so the request is rewritten to a by-title add; the game is real and the undo too.
  await page.route("**/api/wishlist", (r) => (r.request().method() === "POST" ? r.continue({ postData: JSON.stringify({ title, year: 2020 }) }) : r.fallback()));
  const before = await counts(page);
  expect(before).toMatchObject({ backlog: 111, playing: 4, completed: 32 });
  let created = false;
  try {
    await open(page);
    const n = (await wishlist(page)).length;
    const box = searchBox(page);
    await box.fill("zz e2e");
    const list = page.getByRole("listbox", { name: "Search results" });
    await expect(list.getByRole("option", { name: new RegExp(title) }).first()).toBeVisible();
    await expect(list.getByRole("option", { name: /In tracker/ })).toBeVisible();
    // Keyboard: the first result is highlighted; Enter adds it.
    await expect(box).toHaveAttribute("aria-activedescendant", /.+/);
    await box.press("Enter");
    created = true;
    const toast = page.locator(".toast", { hasText: `Added ${title} to your wishlist.` });
    await expect(toast).toBeVisible();
    await expect(row(page, title)).toBeVisible();
    await expect(page.locator("tbody tr[data-id]")).toHaveCount(n + 1);
    expect((await counts(page)).backlog).toBe(112);

    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(page.locator(".toast", { hasText: /Undone[.:]/ })).toBeVisible();
    created = false;
    await expect(row(page, title)).toHaveCount(0);
    await expect(page.locator("tbody tr[data-id]")).toHaveCount(n);
  } finally {
    if (created) {
      const found = (await (await page.request.get("api/games", { params: { q: title } })).json()) as { id: number; title: string }[];
      for (const g of found.filter((g) => g.title === title)) await page.request.delete(`api/games/${g.id}`, { headers: WRITE });
    }
  }
  expect(await counts(page)).toMatchObject({ backlog: 111, playing: 4, completed: 32 });
  expect(errors).toEqual([]);
});

test("set a price by hand, see it marked, then undo", async ({ page }) => {
  const errors = collectErrors(page);
  await signIn(page);
  const item = await wished(page, "price");
  // Nothing checks prices here, so a checked price is filled in on the way to the page. The override stays the server's own.
  await page.route("**/api/wishlist", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const res = await route.fetch();
    const body = await res.json();
    const price = (body.items as { id: number; price: Record<string, unknown> }[]).find((i) => i.id === item.id)?.price;
    if (price) Object.assign(price, { currentMinor: 3499, store: "Steam", checkedAt: new Date().toISOString(), effectiveMinor: price.overrideMinor ?? 3499 });
    await route.fulfill({ response: res, json: body });
  });
  try {
    await open(page);
    await page.getByRole("button", { name: `More actions for ${item.title}` }).click();
    await page.getByRole("menuitem", { name: "Edit price" }).click();
    const dialog = page.getByRole("dialog", { name: "Edit price" });
    await expect(dialog.getByText("Checked price")).toBeVisible();
    // Amounts are read leniently: a currency sign and a decimal comma are fine.
    await dialog.getByLabel(/Your price/).fill("£19,99");
    await expect(dialog.getByText(/= £19\.99/)).toBeVisible();
    await dialog.getByLabel("Note (optional)").fill("Seen in a sale");
    await dialog.getByRole("button", { name: "Save" }).click();
    const toast = page.locator(".toast", { hasText: `Set your price for ${item.title} to £19.99.` });
    await expect(toast).toBeVisible();
    await expect(row(page, item.title).getByText("£19.99")).toBeVisible();
    await expect(row(page, item.title).getByText("Override")).toBeVisible();
    expect((await wishlist(page)).find((i) => i.id === item.id)!.price.overrideMinor).toBe(1999);

    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(page.locator(".toast", { hasText: /Undone[.:]/ })).toBeVisible();
    await expect(row(page, item.title).getByText("Override")).toHaveCount(0);
    expect((await wishlist(page)).find((i) => i.id === item.id)!.price.overrideMinor).toBeNull();
  } finally {
    await page.request.delete(`api/games/${item.id}`, { headers: WRITE });
  }
  expect(errors).toEqual([]);
});

test("search that isn't set up explains itself and still adds by title", async ({ page }) => {
  const errors = collectErrors(page);
  await page.route("**/api/wishlist/search**", (r) =>
    r.fulfill({ status: 503, json: { error: { code: "unavailable", message: "IGDB search isn't set up. Add IGDB_CLIENT_ID and IGDB_CLIENT_SECRET (free Twitch app keys) to the server's environment." } } }),
  );
  await open(page);
  await searchBox(page).fill("hollow knight");
  await expect(page.getByText(/IGDB_CLIENT_ID and IGDB_CLIENT_SECRET in the server's \.env/)).toBeVisible();
  await expect(page.getByRole("option", { name: /Add “hollow knight” by title/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("gallery view shows a card per game with prices, and survives a reload", async ({ page }) => {
  await signIn(page);
  const item = await wished(page, "gallery");
  try {
    expect((await page.request.patch(`api/games/${item.id}/price`, { headers: WRITE, data: { overrideMinor: 1234 } })).ok()).toBeTruthy();
    await open(page);
    const items = await wishlist(page);
    await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Gallery view" }).click();
    await expect(page.locator(".gl-card")).toHaveCount(items.length);
    await expect(page.locator(".gl-card").filter({ hasText: item.title }).locator(".wl-price")).toHaveText("£12.34");
    await pickOption(page, page.getByRole("combobox", { name: "Sort by" }), "Price");
    await page.reload();
    await expect(page.locator(".gl-card").first()).toBeVisible();
    await expect(page.getByRole("group", { name: "View" }).getByRole("button", { name: "Gallery view" })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Table view" }).click();
    await expect(page.locator("tbody tr[data-id]").first()).toBeVisible();
  } finally {
    await page.request.delete(`api/games/${item.id}`, { headers: WRITE });
  }
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("cards instead of a table, nothing overflows, targets are 44px", async ({ page }) => {
    const errors = collectErrors(page);
    await open(page);
    const items = await wishlist(page);
    await expect(page.locator("li.cr")).toHaveCount(items.length);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const kebab = await page.locator("li.cr .kebab").first().boundingBox();
    expect(kebab!.width).toBeGreaterThanOrEqual(44);
    expect(kebab!.height).toBeGreaterThanOrEqual(44);
    const input = await searchBox(page).boundingBox();
    expect(input!.height).toBeGreaterThanOrEqual(44);
    const check = await page.getByRole("button", { name: /Check prices/ }).boundingBox();
    expect(check!.height).toBeGreaterThanOrEqual(44);
    // The wishlist sits under More on a phone.
    await page.getByRole("button", { name: "More", exact: true }).click();
    await expect(page.getByRole("menuitem", { name: /Wishlist/ })).toBeVisible();
    expect(errors).toEqual([]);
  });
});

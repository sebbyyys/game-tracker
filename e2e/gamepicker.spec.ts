/**
 * The game picker against a live instance: Add game (search, pick, pre-filled form, by-hand, 503 state) and Lookup
 * (Find matches fills an item). GET /api/gameinfo/search and the cover pictures are mocked with page.route, and the
 * create call is intercepted so no game is added. The lookup item the test creates is deleted again.
 * Needs AUTH_MODE=none, or E2E_PASSWORD.
 */
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });

const WRITE = { "content-type": "application/json", "x-gt-client": "e2e" };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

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

const SUMMARY = "Brave the forgotten kingdom of Hallownest: a hand-drawn action adventure among twisting caverns, ancient ruins and a hidden, hostile civilisation of bugs.";
const RESULTS = {
  source: "igdb",
  results: [
    { igdbId: 14593, title: "Hollow Knight", year: 2017, platforms: ["PC (Microsoft Windows)", "Linux", "Nintendo Switch", "PlayStation 4"], genres: ["Platform", "Adventure"], isDlc: false, summary: SUMMARY, rating: 90, coverImageId: "co1rgi", steamAppId: 367520, times: { mainMin: 1500, extraMin: 2400, fullMin: 3900 }, alreadyInTracker: null },
    { igdbId: 119133, title: "Hollow Knight: Silksong", year: 2025, platforms: ["PC (Microsoft Windows)"], genres: ["Platform"], isDlc: false, summary: "Play as Hornet.", rating: 88, coverImageId: null, steamAppId: 1030300, times: null, alreadyInTracker: { gameId: 1, status: "backlog", owned: true } },
    { igdbId: 20000, title: "Hollow Knight: Voidheart", year: 2019, platforms: ["PC (Microsoft Windows)"], genres: [], isDlc: true, summary: null, rating: null, coverImageId: null, steamAppId: null, times: null, alreadyInTracker: null },
  ],
};

async function mockSearch(page: Page, handler?: (q: string) => { status: number; body: unknown }) {
  const queries: string[] = [];
  await page.route("**/api/gameinfo/search*", (route) => {
    const q = new URL(route.request().url()).searchParams.get("q") ?? "";
    queries.push(q);
    const r = handler ? handler(q) : { status: 200, body: RESULTS };
    return route.fulfill({ status: r.status, contentType: "application/json", body: JSON.stringify(r.body) });
  });
  await page.route("**/api/igdb/cover/*", (route) => route.fulfill({ status: 200, contentType: "image/png", body: PNG }));
  await page.route("**/api/gameinfo/steam-header/*", (route) => route.fulfill({ status: 200, contentType: "image/png", body: PNG }));
  return queries;
}

test("add game: search, pick a card, the form is pre-filled, and the right ids are sent", async ({ page }) => {
  const errors = collectErrors(page);
  await signIn(page);
  const queries = await mockSearch(page);
  let created: Record<string, unknown> | null = null;
  await page.route("**/api/games", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    created = route.request().postDataJSON();
    return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ result: { id: 999999, title: "Hollow Knight", artKinds: [], artVersion: 0 }, activityId: 0 }) });
  });
  await page.goto("backlog?add=1");
  const dlg = page.getByRole("dialog", { name: "Add game" });
  await expect(dlg).toBeVisible();
  const box = dlg.getByRole("combobox", { name: "Search for a game" });
  await expect(box).toBeFocused();
  await box.fill("hollow");
  const options = dlg.getByRole("option");
  await expect(options).toHaveCount(3);
  expect(queries.at(-1)).toBe("hollow");
  await expect(options.first()).toContainText("Hollow Knight");
  await expect(options.first()).toContainText("2017");
  await expect(options.first()).toContainText("Main story");
  await expect(options.first()).toContainText("25h 00m");
  await expect(options.nth(1)).toContainText("In tracker");
  // Keyboard: Down moves, Enter picks, and Enter never submits the dialog.
  await box.press("ArrowDown");
  await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
  await box.press("ArrowUp");
  await box.press("Enter");
  await expect(dlg.getByLabel("Title")).toHaveValue("Hollow Knight");
  await expect(dlg.getByLabel("Release year")).toHaveValue("2017");
  await expect(dlg.getByLabel("Platform")).toHaveValue("Linux");
  await expect(dlg.getByLabel("Genre")).toHaveValue("Platform");
  await expect(dlg.getByLabel("HLTB main story")).toHaveValue("25h 00m");
  await expect(dlg.getByLabel("HLTB 100%")).toHaveValue("65h 00m");
  await expect(dlg.getByRole("group", { name: "Chosen game: Hollow Knight" })).toContainText("hostile civilisation");
  await dlg.getByLabel("HLTB main + extra").fill("42h");
  await dlg.getByRole("button", { name: "Add game" }).click();
  await expect(page.locator(".toast", { hasText: "Hollow Knight added" })).toBeVisible();
  expect(created).toMatchObject({ title: "Hollow Knight", releaseYear: 2017, platform: "Linux", genre: "Platform", type: "Game", igdbId: 14593, steamAppId: 367520, hltbMain: 1500, hltbExtra: 2520, hltb100: 3900 });
  expect(errors).toEqual([]);
});

test("add game: a DLC pick sets the type, 'Choose a different game' goes back, and 'Enter details by hand' keeps the plain form", async ({ page }) => {
  const errors = collectErrors(page);
  await signIn(page);
  await mockSearch(page);
  await page.goto("backlog?add=1");
  const dlg = page.getByRole("dialog", { name: "Add game" });
  await dlg.getByRole("combobox").fill("hollow");
  await dlg.getByRole("option").nth(2).click();
  await expect(dlg.getByRole("combobox", { name: "Type" })).toContainText("DLC");
  await dlg.getByRole("button", { name: "Choose a different game" }).click();
  await expect(dlg.getByRole("combobox")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.goto("backlog?add=1");
  await dlg.getByRole("button", { name: "Enter details by hand" }).click();
  await expect(dlg.getByLabel("Title")).toHaveValue("");
  await expect(dlg.getByLabel("HLTB main story")).toBeVisible();
  await expect(dlg.getByRole("button", { name: "Add game" })).toBeDisabled();
  await dlg.getByLabel("Title").fill("Hand made");
  await expect(dlg.getByRole("button", { name: "Add game" })).toBeEnabled();
  await page.keyboard.press("Escape");
  expect(errors).toEqual([]);
});

test("add game: when search is off the picker says so and offers the plain form", async ({ page }) => {
  const errors = collectErrors(page);
  await signIn(page);
  await mockSearch(page, () => ({ status: 503, body: { error: { code: "unavailable", message: "Outside lookups are turned off on this server (ENRICH=off), so game search isn't available. You can still enter the details by hand." } } }));
  await page.goto("backlog?add=1");
  const dlg = page.getByRole("dialog", { name: "Add game" });
  await dlg.getByRole("combobox").fill("hollow");
  await expect(dlg.getByRole("heading", { name: "Game search isn't available" })).toBeVisible();
  await expect(dlg.getByText("ENRICH=off")).toBeVisible();
  await dlg.locator(".gp-out").getByRole("button", { name: "Enter details by hand" }).click();
  await expect(dlg.getByLabel("Title")).toBeVisible();
  expect(errors).toEqual([]);
});

test("add game: no matches shows an empty state", async ({ page }) => {
  await signIn(page);
  await mockSearch(page, () => ({ status: 200, body: { source: "igdb", results: [] } }));
  await page.goto("backlog?add=1");
  const dlg = page.getByRole("dialog", { name: "Add game" });
  await dlg.getByRole("combobox").fill("zzzzzz");
  await expect(dlg.getByText('No matches for "zzzzzz"')).toBeVisible();
});

test("lookup: Find matches searches the item's name, fills the lengths and the card shows the details", async ({ page }) => {
  const errors = collectErrors(page);
  await signIn(page);
  const queries = await mockSearch(page);
  await page.addInitScript(() => localStorage.removeItem("gt-lookup-picks"));
  const name = `Hollow Knight picker test ${Date.now()}`;
  const created = await (await page.request.post("api/lookup", { headers: WRITE, data: JSON.stringify({ name }) })).json();
  const itemId: number = created.result.items?.[0]?.id ?? created.result.id;
  try {
    await page.goto("lookup");
    const card = page.locator("tbody tr", { hasText: name });
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Find matches" }).click();
    const dlg = page.getByRole("dialog", { name: "Find matches" });
    await expect(dlg.getByRole("option")).toHaveCount(3);
    expect(queries.at(-1)).toBe(name);
    await dlg.getByRole("option").first().click();
    await expect(dlg.getByLabel("Main story")).toHaveValue("25h 00m");
    await dlg.getByLabel("Main story").fill("24h");
    await dlg.getByRole("button", { name: "Save lengths" }).click();
    await expect(page.locator(".toast", { hasText: "Filled in" })).toBeVisible();
    await page.getByRole("button", { name: /^Filled/ }).click();
    const filled = page.locator("tbody tr", { hasText: name });
    await expect(filled).toContainText("Matched as Hollow Knight");
    await expect(filled).toContainText("24h 00m");
    await expect(filled).toContainText("hostile civilisation");
    await expect(filled.getByRole("button", { name: "Add to backlog" })).toBeVisible();
    const item = await (await page.request.get("api/lookup")).json();
    const stored = (item as { id: number; hltbMainMin: number; hltbExtraMin: number; hltb100Min: number; matchedAs: string }[]).find((i) => i.id === itemId)!;
    expect(stored).toMatchObject({ hltbMainMin: 1440, hltbExtraMin: 2400, hltb100Min: 3900, matchedAs: "Hollow Knight" });
  } finally {
    await page.request.delete(`api/lookup/${itemId}`, { headers: WRITE });
    await page.evaluate(() => localStorage.removeItem("gt-lookup-picks"));
  }
  expect(errors).toEqual([]);
});

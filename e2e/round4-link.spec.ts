/**
 * Add from a link: paste a store link into Add game, and the phone share target (/share). GET /api/gameinfo/from-link
 * and the pictures are mocked with page.route, and the create call is intercepted so no game is added.
 * Needs AUTH_MODE=none, or E2E_PASSWORD.
 */
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const HADES = { igdbId: 3001, title: "Hades", year: 2020, platforms: ["PC (Microsoft Windows)"], genres: ["Roguelike"], isDlc: false, summary: "Defy the god of the dead.", rating: 93, coverImageId: null, wikiPageId: null, steamAppId: 1145360, times: { mainMin: 1200, extraMin: 1500, fullMin: 3000 }, alreadyInTracker: null };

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

async function mocks(page: Page, respond?: (url: string) => { status: number; body: unknown }) {
  const urls: string[] = [];
  await page.route("**/api/gameinfo/from-link*", (route) => {
    const u = new URL(route.request().url()).searchParams.get("url") ?? "";
    urls.push(u);
    const r = respond ? respond(u) : { status: 200, body: { candidate: HADES, matchedBy: "steam", note: null } };
    return route.fulfill({ status: r.status, contentType: "application/json", body: JSON.stringify(r.body) });
  });
  await page.route("**/api/gameinfo/steam-header/*", (route) => route.fulfill({ status: 200, contentType: "image/png", body: PNG }));
  await page.route("**/api/gameinfo/steam-cover/*", (route) => route.fulfill({ status: 200, contentType: "image/png", body: PNG }));
  let created: Record<string, unknown> | null = null;
  await page.route("**/api/games", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    created = route.request().postDataJSON();
    return route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ result: { id: 999999, title: "Hades", artKinds: [], artVersion: 0 }, activityId: 0 }) });
  });
  return { urls, created: () => created };
}

test("paste a Steam link: the game card shows, and Add game sends the Steam app id", async ({ page }) => {
  await signIn(page);
  const m = await mocks(page);
  await page.goto("backlog?add=1");
  const dlg = page.getByRole("dialog", { name: "Add game" });
  await expect(dlg).toContainText("paste a link from Steam, IGDB, GOG, Epic, Loaded or Wikipedia");
  const box = dlg.getByRole("combobox", { name: "Search for a game" });
  await box.fill("https://store.steampowered.com/app/1145360/Hades/");
  const options = dlg.getByRole("option");
  await expect(options).toHaveCount(1);
  await expect(options.first()).toContainText("Hades");
  expect(m.urls.at(-1)).toBe("https://store.steampowered.com/app/1145360/Hades/");
  await box.press("Enter");
  await expect(dlg.getByLabel("Title")).toHaveValue("Hades");
  await dlg.getByRole("button", { name: "Add game" }).click();
  await expect(page.locator(".toast", { hasText: "Hades added" })).toBeVisible();
  expect(m.created()).toMatchObject({ title: "Hades", releaseYear: 2020, igdbId: 3001, steamAppId: 1145360, hltbMain: 1200 });
});

test("a link that is a close match shows its note; a bad link shows the server's message", async ({ page }) => {
  await signIn(page);
  await mocks(page, (u) =>
    u.includes("gog.com")
      ? { status: 200, body: { candidate: HADES, matchedBy: "title", note: 'Closest match for "hades two". Check it is the right game.' } }
      : { status: 400, body: { error: { code: "bad_request", message: "I can't read that link." } } },
  );
  await page.goto("backlog?add=1");
  const dlg = page.getByRole("dialog", { name: "Add game" });
  const box = dlg.getByRole("combobox", { name: "Search for a game" });
  await box.fill("https://www.gog.com/en/game/hades_two");
  await expect(dlg.getByRole("option")).toHaveCount(1);
  await expect(dlg.getByRole("status")).toContainText("Closest match for");
  await box.fill("https://example.com/whatever");
  await expect(dlg.getByText("That link didn't work")).toBeVisible();
  await expect(dlg.getByText("I can't read that link.")).toBeVisible();
});

test("share target: a link inside shared text opens Add game with the candidate", async ({ page }) => {
  await signIn(page);
  const m = await mocks(page);
  await page.goto("share?text=Look%20https%3A%2F%2Fstore.steampowered.com%2Fapp%2F1145360%2FHades%2F&title=Hades");
  const dlg = page.getByRole("dialog", { name: "Add game" });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByRole("option")).toHaveCount(1);
  await expect(dlg.getByRole("option").first()).toContainText("Hades");
  expect(m.urls.at(-1)).toBe("https://store.steampowered.com/app/1145360/Hades/");
  await expect(page).toHaveURL(/\/backlog$/);
});

test("share target: with no link the shared title is searched, and the manifest declares the target", async ({ page }) => {
  await signIn(page);
  const searches: string[] = [];
  await page.route("**/api/gameinfo/search*", (route) => {
    searches.push(new URL(route.request().url()).searchParams.get("q") ?? "");
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ source: "igdb", results: [HADES] }) });
  });
  await page.route("**/api/gameinfo/steam-header/*", (route) => route.fulfill({ status: 200, contentType: "image/png", body: PNG }));
  await page.goto("share?title=Hades");
  const dlg = page.getByRole("dialog", { name: "Add game" });
  await expect(dlg.getByRole("combobox")).toHaveValue("Hades");
  await expect(dlg.getByRole("option")).toHaveCount(1);
  expect(searches.at(-1)).toBe("Hades");
  const manifest = await (await page.request.get("manifest.webmanifest")).json();
  expect(manifest.share_target).toMatchObject({ method: "GET", params: { title: "title", text: "text", url: "url" } });
});

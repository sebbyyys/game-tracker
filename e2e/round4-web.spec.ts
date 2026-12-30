/**
 * Round 4, web side: the add-game cover falls back steam-cover to steam-header, the drawer shows Steam play time and
 * the release date with its two lookups, and Settings lists the outside sources. Every new endpoint is mocked with
 * page.route, so nothing is changed and nothing leaves the app. Needs AUTH_MODE=none, or E2E_PASSWORD.
 */
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });

const JSON_H = { contentType: "application/json" };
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

test("add game: a Steam-only result tries the portrait capsule, then the header", async ({ page }) => {
  await signIn(page);
  const hits: string[] = [];
  await page.route("**/api/gameinfo/search*", (route) =>
    route.fulfill({
      status: 200,
      ...JSON_H,
      body: JSON.stringify({ source: "steam", results: [{ igdbId: null, title: "Hades", year: 2020, platforms: [], genres: [], isDlc: false, summary: null, rating: null, coverImageId: null, steamAppId: 1145360, times: null, alreadyInTracker: null }] }),
    }),
  );
  await page.route("**/api/gameinfo/steam-cover/*", (route) => (hits.push("cover"), route.fulfill({ status: 404, ...JSON_H, body: "{}" })));
  await page.route("**/api/gameinfo/steam-header/*", (route) => (hits.push("header"), route.fulfill({ status: 200, contentType: "image/png", body: PNG })));
  await page.goto("backlog?add=1");
  const dlg = page.getByRole("dialog", { name: "Add game" });
  await dlg.getByRole("combobox").fill("hades");
  const card = dlg.getByRole("option").first();
  await expect(card).toContainText("Hades");
  await expect(card.locator(".gp-cover img.on").last()).toHaveAttribute("src", /steam-header\/1145360/);
  await expect(dlg.getByText(/Settings, Lookups and prices/)).toBeVisible();
  // The cover that failed is asked for once more, to tell "there is none" from a hiccup; a 404 settles it.
  await page.waitForTimeout(4000);
  expect([...hits].sort()).toEqual(["cover", "cover", "header"]);
  expect(hits[0]).toBe("cover");
});

test("drawer: Steam play time, release date, and the two lookups", async ({ page }) => {
  await signIn(page);
  const list = (await (await page.request.get("api/games")).json()) as { id: number; title: string }[];
  const id = list[0]!.id;
  await page.route(new RegExp(`/api/games/${id}$`), async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const res = await route.fetch();
    const body = await res.json();
    body.game = { ...body.game, steamPlaytimeMin: 1390, steamLastPlayedOn: "2026-11-02", releaseDate: "2027-11-19", detailsCheckedAt: null };
    return route.fulfill({ response: res, json: body });
  });
  const calls: string[] = [];
  await page.route(new RegExp(`/api/games/${id}/details$`), (route) => {
    calls.push("details");
    return route.fulfill({ status: 200, ...JSON_H, body: JSON.stringify({ result: {}, activityId: calls.length === 1 ? null : 7, filled: calls.length === 1 ? [] : ["releaseYear", "genre"] }) });
  });
  await page.route(new RegExp(`/api/games/${id}/enrich$`), async (route) => {
    calls.push("enrich");
    return route.fulfill({ status: 409, ...JSON_H, body: JSON.stringify({ error: { code: "conflict", message: "Lookups are off." } }) });
  });
  await page.goto(`backlog?game=${id}`);
  const drawer = page.getByRole("dialog").last();
  await expect(drawer.getByText("Played on Steam")).toBeVisible();
  await expect(drawer.getByText("23h 10m")).toBeVisible();
  await expect(drawer.getByText("Last played 2 Nov 2026")).toBeVisible();
  await expect(drawer.getByText("Out 19 Nov 2027")).toBeVisible();

  await drawer.getByRole("button", { name: "Fill in details" }).click();
  await expect(page.locator(".toast", { hasText: "Nothing to fill" })).toBeVisible();
  await drawer.getByRole("button", { name: "Fill in details" }).click();
  const filled = page.locator(".toast", { hasText: "Filled release year and genre" });
  await expect(filled).toBeVisible();
  await expect(filled.getByRole("button", { name: "Undo" })).toBeVisible();

  await drawer.getByRole("button", { name: "Refresh art" }).click();
  await expect(page.locator(".toast", { hasText: "Lookups are turned off" })).toBeVisible();
  expect(calls).toEqual(["details", "details", "enrich"]);
});

test("settings: the Integrations table shows what is on and what to set for what is off", async ({ page }) => {
  await signIn(page);
  await page.route("**/api/enrich/sources", (route) =>
    route.fulfill({ status: 200, ...JSON_H, body: JSON.stringify({ enrich: true, steam: true, igdb: false, steamgriddb: false, itad: true, ggdeals: false, wikipedia: true }) }),
  );
  await page.goto("settings#sources");
  const sec = page.locator("#sources");
  await expect(sec.getByRole("heading", { name: "Integrations" })).toBeVisible();
  await expect(sec.locator('[data-source="steam"]')).toHaveText("On");
  await expect(sec.locator('[data-source="igdb"]')).toHaveText("Off");
  await expect(sec).toContainText("IGDB_CLIENT_ID");
  await expect(sec).toContainText("IGDB_CLIENT_SECRET");
  await expect(sec).toContainText("STEAMGRIDDB_API_KEY");
  await expect(sec).toContainText("GGDEALS_API_KEY");
  await expect(sec).toContainText("restart");

  await page.route("**/api/enrich/sources", (route) =>
    route.fulfill({ status: 200, ...JSON_H, body: JSON.stringify({ enrich: false, steam: true, igdb: true, steamgriddb: true, itad: true, ggdeals: true, wikipedia: false }) }),
  );
  await page.reload();
  await expect(page.locator("#sources")).toContainText("ENRICH=off");
  await expect(page.locator('#sources [data-source="igdb"]')).toHaveText("Off");
});

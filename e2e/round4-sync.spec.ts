/**
 * Round 4: Steam suggestions on the dashboard and the Steam sync controls in Settings.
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

async function mockSuggestions(page: Page, calls: string[]) {
  const games = (await (await page.request.get("api/games")).json()) as { id: number; title: string }[];
  let open = [
    { id: 9001, gameId: games[0]!.id, title: games[0]!.title, status: "backlog", kind: "start_playing", reason: "You played 2h 10m on Steam since 3 Dec.", payload: { playedMin: 130 }, createdAt: "2026-12-14T10:00:00Z" },
    { id: 9002, gameId: games[1]!.id, title: games[1]!.title, status: "playing", kind: "mark_complete", reason: "You unlocked “Credits” on Steam.", payload: { playedMin: 1260, achievement: "Credits" }, createdAt: "2026-12-14T09:00:00Z" },
  ];
  await page.route("**/api/suggestions", (r) => r.fulfill({ json: { items: open } }));
  await page.route("**/api/suggestions/*/*", (r) => {
    const m = new URL(r.request().url()).pathname.match(/suggestions\/(\d+)\/(\w+)/)!;
    calls.push(`${m[2]} ${m[1]}`);
    open = open.filter((s) => s.id !== Number(m[1]));
    return r.fulfill({ json: { result: { id: Number(m[1]) }, activityId: m[2] === "accept" && m[1] === "9001" ? 987654321 : null } });
  });
  return { games, open: () => open };
}

test("dashboard suggestions: start playing, dismiss, mark complete", async ({ page }) => {
  await signIn(page);
  const calls: string[] = [];
  const { games } = await mockSuggestions(page, calls);
  await page.goto("./");
  const card = page.getByRole("region", { name: "From Steam" });
  await expect(card).toBeVisible();
  await expect(card.getByText("You played 2h 10m on Steam since 3 Dec.")).toBeVisible();
  await expect(card.getByText("You unlocked “Credits” on Steam.")).toBeVisible();

  await card.getByRole("button", { name: "Start playing" }).click();
  await expect(page.getByText(`Started ${games[0]!.title}`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo" }).first()).toBeVisible();
  expect(calls).toEqual(["accept 9001"]);
  await expect(card.getByText("You played 2h 10m")).toHaveCount(0);

  await card.getByRole("button", { name: "Mark complete" }).click();
  const dlg = page.getByRole("dialog", { name: "Mark complete" });
  await expect(dlg).toBeVisible();
  await expect(dlg.getByLabel("Hours played")).toHaveValue(/21h/);
  await dlg.getByRole("button", { name: "Cancel" }).click();
  expect(calls).toEqual(["accept 9001"]);

  await card.getByRole("button", { name: "Not yet" }).click();
  await expect(page.getByRole("region", { name: "From Steam" })).toHaveCount(0);
  expect(calls).toEqual(["accept 9001", "dismiss 9002"]);
});

test("dashboard suggestions: completing the game resolves the suggestion", async ({ page }) => {
  await signIn(page);
  const calls: string[] = [];
  const { games } = await mockSuggestions(page, calls);
  await page.route(new RegExp(`/api/games/${games[1]!.id}/complete$`), (r) => (calls.push("complete"), r.fulfill({ json: { result: { game: {}, completion: {} }, activityId: 987654322 } })));
  await page.goto("./");
  const card = page.getByRole("region", { name: "From Steam" });
  await card.getByRole("button", { name: "Mark complete" }).click();
  const dlg = page.getByRole("dialog", { name: "Mark complete" });
  await dlg.getByRole("button", { name: "Mark complete" }).click();
  await expect.poll(() => calls).toEqual(["complete", "accept 9002"]);
});

test("dashboard: a missing suggestions endpoint shows nothing", async ({ page }) => {
  await signIn(page);
  await page.route("**/api/suggestions", (r) => r.fulfill({ status: 404, json: { error: "Not found" } }));
  await page.goto("./");
  await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  await expect(page.getByRole("region", { name: "From Steam" })).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("settings: Steam sync controls and Sync now", async ({ page }) => {
  await signIn(page);
  let synced = 0;
  await page.route("**/api/import/steam", (r) => r.fulfill({ json: { configured: true } }));
  const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
  await page.route("**/api/steam/sync/status", (r) => r.fulfill({ json: { configured: true, playtime: { lastRunAt: ago(3), lastError: null }, wishlist: { lastRunAt: ago(3), lastError: synced ? null : "Your Steam wishlist is private", added: synced ? 5 : 4 } } }));
  await page.route("**/api/steam/sync", (r) => (synced++, r.fulfill({ json: { configured: true, playtime: { lastRunAt: ago(0), lastError: null }, wishlist: { lastRunAt: ago(0), lastError: null, added: 5 } } })));
  await openSettings(page, "steam");
  const sec = page.locator("#steam");
  await expect(sec.getByRole("group", { name: "Play time from Steam" }).getByRole("button", { name: "Ask before starting" })).toHaveAttribute("aria-pressed", "true");
  await sec.getByRole("button", { name: "Start automatically" }).click();
  await expect(sec.getByRole("button", { name: "Start automatically" })).toHaveAttribute("aria-pressed", "true");
  // The wishlist control shows whatever the server has saved (new installs: "Ask before adding"; upgraded ones: "Add automatically").
  const wishlistMode = (await (await page.request.get("api/settings", { headers: { "x-gt-client": "1" } })).json()).steam?.wishlistSync ?? "ask";
  const wishlistLabel = { ask: "Ask before adding", auto: "Add automatically", off: "Off" }[wishlistMode as "ask" | "auto" | "off"];
  await expect(sec.getByRole("group", { name: "New games on my Steam wishlist" }).getByRole("button", { name: wishlistLabel })).toHaveAttribute("aria-pressed", "true");
  await expect(sec.getByText("Your Steam wishlist is private")).toBeVisible();
  await expect(sec.getByText(/4 games added/)).toBeVisible();
  await sec.getByRole("button", { name: "Sync now" }).click();
  await expect.poll(() => synced).toBe(1);
  await expect(sec.getByText(/5 games added/)).toBeVisible();
});

test("settings: Sync now shows the error when Steam is not set up", async ({ page }) => {
  await signIn(page);
  await page.route("**/api/import/steam", (r) => r.fulfill({ json: { configured: true } }));
  await page.route("**/api/steam/sync/status", (r) => r.fulfill({ json: { configured: true, playtime: { lastRunAt: null, lastError: null }, wishlist: { lastRunAt: null, lastError: null, added: 0 } } }));
  await page.route("**/api/steam/sync", (r) => r.fulfill({ status: 503, json: { error: { code: "not_configured", message: "Steam isn't set up. Add STEAM_API_KEY and STEAM_ID." } } }));
  await openSettings(page, "steam");
  await page.locator("#steam").getByRole("button", { name: "Sync now" }).click();
  await expect(page.locator("#steam").getByRole("alert")).toContainText("Steam isn't set up");
});

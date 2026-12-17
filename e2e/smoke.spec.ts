/**
 * Smoke test against a running instance (normally the Docker container):
 * healthz → sign in → dashboard → add a game, start it, log 1h 30m from the UI, mark it complete →
 * stats change → clean up. Also asserts no console errors and no requests leave the app's origin.
 */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const PASSWORD = process.env.E2E_PASSWORD;
const WRITE = { "content-type": "application/json", "x-gt-client": "e2e" };

interface Stats {
  tiles: {
    completedAllTime: { value: number };
    nowPlaying: { value: number };
    hoursLogged: { value: number };
  };
}

async function api<T>(req: APIRequestContext, method: string, path: string, body?: unknown): Promise<T> {
  const res = await req.fetch(path, { method, headers: WRITE, data: body === undefined ? undefined : JSON.stringify(body) });
  expect(res.ok(), `${method} ${path} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return (await res.json()) as T;
}

/** Collect console errors and any request to another origin for the whole test. */
function watch(page: Page, origin: string) {
  const problems: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("request", (r) => {
    const url = r.url();
    if (!url.startsWith(origin) && !url.startsWith("data:") && !url.startsWith("blob:")) problems.push(`external request: ${url}`);
  });
  return problems;
}

test("healthz reports ok with the database up", async ({ request }) => {
  const res = await request.get("healthz");
  expect(res.status()).toBe(200);
  expect(await res.json()).toMatchObject({ status: "ok" });
});

test("sign in, log time from the dashboard, complete a game, stats update", async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const problems = watch(page, origin);

  await page.goto("./");
  const status = await (await page.request.get("api/auth/status")).json();
  if (status.authMode === "password" && !status.signedIn) {
    test.skip(!PASSWORD, "Instance needs a password: set E2E_PASSWORD");
    await page.getByLabel("Username").fill(process.env.E2E_USERNAME ?? "admin");
    await page.getByLabel("Password").fill(PASSWORD!);
    await page.getByRole("button", { name: "Sign in" }).click();
  }
  await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();

  const before = await api<Stats>(page.request, "GET", "api/stats");
  const title = `E2E smoke ${Date.now()}`;
  const created = await api<{ result: { id: number } }>(page.request, "POST", "api/games", { title, platform: "PC", hltbMainMin: "10h" });
  const gameId = created.result.id;

  try {
    await api(page.request, "POST", `api/games/${gameId}/start`, { target: "Main" });

    // Log 1h from the game drawer (Now playing no longer has add-time buttons).
    await page.goto(`./?game=${gameId}`);
    const collapsed = page.locator(".chips .addtime").first();
    if (await collapsed.isVisible()) await collapsed.click();
    await page.getByRole("button", { name: `Add 1h to ${title}` }).first().click();
    await expect(page.getByText(/Added 1h/).first()).toBeVisible();

    // And 30m more through the API with a duration string.
    const playing = await api<{ rows: { game: { id: number }; playthrough: { id: number; playedMin: number } }[] }>(page.request, "GET", "api/views/playing");
    const row = playing.rows.find((r) => r.game.id === gameId);
    expect(row, "started game appears in Now playing").toBeTruthy();
    expect(row!.playthrough.playedMin).toBe(60);
    await api(page.request, "POST", `api/playthroughs/${row!.playthrough.id}/sessions`, { duration: "30m" });

    const mid = await api<Stats>(page.request, "GET", "api/stats");
    expect(mid.tiles.nowPlaying.value).toBe(before.tiles.nowPlaying.value + 1);

    await api(page.request, "POST", `api/games/${gameId}/complete`, { score: 9 });
    const after = await api<Stats>(page.request, "GET", "api/stats");
    expect(after.tiles.completedAllTime.value).toBe(before.tiles.completedAllTime.value + 1);
    expect(after.tiles.nowPlaying.value).toBe(before.tiles.nowPlaying.value);
    expect(after.tiles.hoursLogged.value).toBe(before.tiles.hoursLogged.value + 90);

    // The completed table shows it.
    await page.goto("completed");
    await expect(page.getByText(title).first()).toBeVisible();
  } finally {
    await api(page.request, "DELETE", `api/games/${gameId}`);
  }

  const end = await api<Stats>(page.request, "GET", "api/stats");
  expect(end.tiles.completedAllTime.value).toBe(before.tiles.completedAllTime.value);
  expect(problems).toEqual([]);
});

test("API docs load offline", async ({ page, baseURL }) => {
  const problems = watch(page, new URL(baseURL!).origin);
  await page.goto("api/docs");
  await expect(page.getByText("Game Tracker API").first()).toBeVisible({ timeout: 20_000 });
  expect(problems.filter((p) => p.startsWith("external"))).toEqual([]);
});

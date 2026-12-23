/**
 * Round 4: Linux compatibility (ProtonDB tier and Steam Deck rating). The Backlog view is mocked with page.route so no data
 * is changed; the "Runs well on Linux" filter checks the request the dialog sends and the server's own filtering.
 * Needs AUTH_MODE=none, or E2E_PASSWORD.
 */
import { expect, test, type Page } from "@playwright/test";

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

type Row = { game: Record<string, unknown> };

/** The first three Backlog rows get known ratings; the rest keep none. Returns their titles. */
async function mockBacklog(page: Page): Promise<string[]> {
  const titles: string[] = [];
  await page.route("**/api/views/backlog", async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    const rows = body.rows as Row[];
    const set: [string | null, string | null][] = [["platinum", "verified"], ["borked", "unsupported"], ["silver", null]];
    rows.forEach((r, i) => {
      const [tier, deck] = set[i] ?? [null, null];
      Object.assign(r.game, { protondbTier: tier, deckStatus: deck, compatCheckedAt: tier ? "2026-12-14T10:00:00Z" : null });
      if (i < 3) titles.push(String(r.game.title));
    });
    await route.fulfill({ response: res, json: body });
  });
  return titles;
}

test.describe("Linux compatibility", () => {
  test("the Backlog has a Linux column with a word for every rating", async ({ page }) => {
    await signIn(page);
    await mockBacklog(page);
    await page.goto("./backlog?sort=title");
    const head = page.getByRole("columnheader", { name: /^Linux/ });
    await expect(head).toBeVisible();
    await expect(page.getByTitle("ProtonDB rating: Platinum").first()).toBeVisible();
    await expect(page.getByTitle("ProtonDB rating: Platinum").first()).toContainText("Platinum");
    await expect(page.getByTitle("Steam Deck: Verified").first()).toContainText("Verified");
    await expect(page.getByTitle("ProtonDB rating: Borked").first()).toContainText("Borked");
    await expect(page.getByTitle("Steam Deck: Unsupported").first()).toContainText("Unsupported");
    await expect(page.getByTitle("ProtonDB rating: Silver").first()).toContainText("Silver");
  });

  test("the Linux column is left out on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);
    await mockBacklog(page);
    await page.goto("./backlog");
    await expect(page.getByRole("heading", { name: "Backlog", level: 1 })).toBeVisible();
    await expect(page.getByTitle("ProtonDB rating: Platinum")).toHaveCount(0);
  });

  test("Pick for tonight asks the server for Linux-friendly games only when the box is ticked", async ({ page }) => {
    await signIn(page);
    const urls: string[] = [];
    page.on("request", (r) => {
      if (/\/api\/pick(\?|$)/.test(r.url())) urls.push(r.url());
    });
    await page.goto("./?pick=1");
    const box = page.getByRole("checkbox", { name: "Runs well on Linux" });
    await expect(box).toBeVisible();
    await expect(box).not.toBeChecked();
    await expect.poll(() => urls.length).toBeGreaterThan(0);
    expect(urls.every((u) => !u.includes("linux="))).toBe(true);
    urls.length = 0;
    await box.check();
    await expect.poll(() => urls.some((u) => new URL(u).searchParams.get("linux") === "1")).toBe(true);
  });

  test("the server keeps only rated games in the pool, and games with no data are left out", async ({ page }) => {
    await signIn(page);
    const all = (await (await page.request.get("api/pick/pool")).json()) as { games: { gameId: number }[] };
    const linux = (await (await page.request.get("api/pick/pool?linux=1")).json()) as { games: { gameId: number }[] };
    const allIds = new Set(all.games.map((g) => g.gameId));
    expect(linux.games.every((g) => allIds.has(g.gameId))).toBe(true);
    expect(linux.games.length).toBeLessThanOrEqual(all.games.length);
    const index = (await (await page.request.get("api/games")).json()) as { id: number; protondbTier: string | null; deckStatus: string | null }[];
    const byId = new Map(index.map((g) => [g.id, g]));
    for (const g of linux.games) {
      const x = byId.get(g.gameId)!;
      expect(["platinum", "gold"].includes(x.protondbTier ?? "") || ["verified", "playable"].includes(x.deckStatus ?? "")).toBe(true);
    }
  });

  test("the drawer shows the rating and Check Linux again posts to the compat route (mocked)", async ({ page }) => {
    await signIn(page);
    const headers = { "x-gt-client": "1" };
    const made = await page.request.post("api/games", { headers, data: { title: `Zz e2e compat ${Date.now()}`, steamAppId: 900_000_000 + (Date.now() % 1_000_000) } });
    expect(made.ok()).toBeTruthy();
    const id = ((await made.json()) as { result: { id: number } }).result.id;
    try {
      let posted = 0;
      const g = await (await page.request.get(`api/games/${id}`)).json(); // read up front, not inside the route handler
      await page.route(`**/api/games/${id}/compat`, async (route) => {
        posted++;
        await route.fulfill({ json: { result: { ...(g.game ?? g), protondbTier: "gold", deckStatus: "playable", compatCheckedAt: new Date().toISOString() }, activityId: null } });
      });
      await page.goto(`./backlog?game=${id}`);
      const drawer = page.getByRole("dialog");
      await expect(drawer.getByText(/^Checked |^Not checked yet/)).toBeVisible();
      await drawer.getByRole("button", { name: "Check Linux again" }).click();
      await expect.poll(() => posted).toBe(1);
    } finally {
      await page.request.delete(`api/games/${id}`, { headers });
    }
  });
});

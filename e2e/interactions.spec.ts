/**
 * UI interactions against a live instance (dev server or container). Every test cleans up what it creates.
 * Needs AUTH_MODE=none, or E2E_PASSWORD (signs in first).
 */
import { expect, test, type Page } from "@playwright/test";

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
    // A 4xx the test provokes on purpose is logged by the browser as a failed resource; ignore those.
    if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text());
  });
  return errors;
}

test("backlog row opens the drawer; Esc closes it and keeps the page", async ({ page }) => {
  const errors = collectErrors(page);
  await signIn(page);
  await page.goto("backlog");
  const firstTitle = page.locator(".bl-table tbody tr .ttl .t").first();
  const title = (await firstTitle.textContent())!;
  await firstTitle.click();
  await expect(page).toHaveURL(/[?&]game=\d+/);
  const drawer = page.getByRole("dialog", { name: title });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("tab", { name: "Overview" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(page).not.toHaveURL(/game=/);
  expect(errors).toEqual([]);
});

test("command palette opens with Ctrl+K and ?add=1 opens Add game", async ({ page }) => {
  const errors = collectErrors(page);
  await signIn(page);
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog").getByLabel("Search")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.goto("backlog?add=1");
  await expect(page.getByRole("dialog", { name: "Add game" })).toBeVisible();
  await expect(page).not.toHaveURL(/add=1/);
  expect(errors).toEqual([]);
});

test("lookup: promoting a title already in the tracker offers Open game", async ({ page }) => {
  const errors = collectErrors(page);
  await signIn(page);
  // Pick a title that exists so the promote is a duplicate.
  const games = (await (await page.request.get("api/games")).json()) as { id: number; title: string }[];
  const existing = games[0]!;
  const created = await (
    await page.request.post("api/lookup", { headers: WRITE, data: JSON.stringify({ name: existing.title }) })
  ).json();
  const itemId: number = created.result.items?.[0]?.id ?? created.result.id;
  try {
    // Hermes fills the times; only Filled items can be added to the backlog.
    const filled = await page.request.post(`api/lookup/${itemId}/fill`, { headers: WRITE, data: JSON.stringify({ main: "5h", matchedAs: existing.title, matchPct: 100 }) });
    expect(filled.ok()).toBeTruthy();
    await page.goto("lookup");
    await page.getByRole("button", { name: /^Filled/ }).click();
    const row = page.locator("tbody tr", { hasText: existing.title }).first();
    await row.getByRole("button", { name: "Add to backlog" }).click();
    const toast = page.locator(".toast", { hasText: `Already in your tracker as ${existing.title}` });
    await expect(toast).toBeVisible();
    await toast.getByRole("button", { name: "Open game" }).click();
    await expect(page).toHaveURL(new RegExp(`game=${existing.id}`));
    await page.keyboard.press("Escape");
  } finally {
    await page.request.delete(`api/lookup/${itemId}`, { headers: WRITE });
  }
  expect(errors).toEqual([]);
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("backlog filter sheet drives the column facets", async ({ page }) => {
    const errors = collectErrors(page);
    await signIn(page);
    await page.goto("backlog");
    const status = page.locator(".status");
    await expect(status).toContainText("rows");
    const before = await status.textContent();
    await page.getByRole("button", { name: "Filters" }).click();
    const sheet = page.getByRole("dialog", { name: "Filters" });
    await expect(sheet.getByRole("group", { name: "Length" })).toBeVisible();
    await sheet.getByRole("group", { name: "Length" }).locator("label").first().click();
    await sheet.getByRole("button", { name: /^Show \d+ games?$/ }).click();
    await expect(sheet).toBeHidden();
    await expect(page.locator(".fchip")).toHaveCount(1);
    expect(await status.textContent()).not.toBe(before);
    expect(errors).toEqual([]);
  });

  test("add time from the game drawer opens ready to type", async ({ page }) => {
    await signIn(page);
    const playing = await (await page.request.get("api/views/playing")).json();
    test.skip(playing.rows.length === 0, "Nothing in Now playing");
    const { game, playthrough } = playing.rows[0];
    await page.goto(`playing?game=${game.id}`);
    await page.locator(".dw-bar").getByRole("button", { name: "Log time" }).click(); // one tap
    await expect(page.getByRole("dialog", { name: "Log time" }).getByLabel("How long")).toBeFocused();
    await page.keyboard.type("30m");
    await page.keyboard.press("Enter");
    const toast = page.locator(".toast", { hasText: `to ${game.title}` });
    await expect(toast).toBeVisible();
    const after = await (await page.request.get("api/views/playing")).json();
    const pt = after.rows.find((r: { playthrough: { id: number } }) => r.playthrough.id === playthrough.id).playthrough;
    expect(pt.playedMin).toBe(playthrough.playedMin + 30);
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(page.locator(".toast", { hasText: /Undone[.:]/ })).toBeVisible(); // a log names what was undone
  });
});

test("art: pin a Steam app by store link, mark not on Steam, look it up again", async ({ page }) => {
  test.setTimeout(240_000); // the new game waits its turn in the art-lookup queue, which may hold other work
  await signIn(page);
  const status = await (await page.request.get("api/enrich")).json();
  test.skip(!status.enabled, "Art lookup is off on this instance (ENRICH=off)");
  test.skip(status.paused, "Art lookup is paused (Steam asked it to slow down); try again in a few minutes");
  const errors = collectErrors(page);
  const title = `Zz e2e art ${Date.now()}`; // no Steam or Backloggd match
  const created = await page.request.post("api/games", { headers: WRITE, data: { title } });
  const id = (await created.json()).result.id as number;
  const game = async () => (await (await page.request.get(`api/games/${id}`)).json()).game;
  try {
    await expect.poll(async () => (await game()).artStatus, { timeout: 120_000 }).toBe("not_found");
    await page.goto(`backlog?game=${id}`);
    const drawer = page.getByRole("dialog", { name: title });
    await drawer.getByRole("tab", { name: "Edit" }).click();
    const art = drawer.getByRole("group", { name: "Art" });
    await expect(art.getByText("No Steam match for this title")).toBeVisible();

    const field = art.getByLabel("Steam app");
    await field.fill("not a link");
    await expect(art.getByRole("button", { name: "Use this app" })).toBeDisabled();
    await field.fill("https://store.steampowered.com/app/367520/Hollow_Knight/");
    await art.getByRole("button", { name: "Use this app" }).click();
    await expect(art.getByText("Art from Steam (app 367520)")).toBeVisible({ timeout: 60_000 });
    await expect(drawer.getByRole("img", { name: `${title} cover art` })).toBeVisible();
    expect((await game()).artKinds).toContain("header");

    await art.getByRole("button", { name: "Not on Steam" }).click();
    await expect(art.getByText("Marked as not on Steam")).toBeVisible({ timeout: 30_000 });
    await expect(drawer.getByRole("img", { name: `${title} cover art` })).toHaveCount(0);

    await art.getByRole("button", { name: "Look up on Steam" }).click();
    await expect(art.getByText("No Steam match for this title")).toBeVisible({ timeout: 30_000 });
    expect(errors).toEqual([]);
  } finally {
    await page.request.delete(`api/games/${id}`, { headers: WRITE });
  }
});

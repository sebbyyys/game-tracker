/**
 * Round 16: Achievements "One game" tab. Creates two throwaway games with hand-added achievements through the API and deletes
 * them at the end, so it doesn't depend on the dev data. Needs AUTH_MODE=none, or E2E_PASSWORD.
 */
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });

const HEADERS = { "x-gt-client": "1" };
const STAMP = Date.now();
const TITLE = `One Game ${STAMP}`;
const OTHER = `Other Game ${STAMP}`;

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

let gameId = 0;
let otherId = 0;
test.beforeEach(async ({ page }) => {
  await signIn(page);
  const mk = async (title: string) => (await (await page.request.post("api/games", { headers: HEADERS, data: { title } })).json()).result.id as number;
  gameId = await mk(TITLE);
  otherId = await mk(OTHER);
  const add = (gid: number, data: object) => page.request.post("api/achievements", { headers: HEADERS, data: { gameId: gid, ...data } });
  await add(gameId, { name: "Ultra Win", description: "Do the hardest thing.", rarityPct: 1.4 });
  await add(gameId, { name: "Rare Win", description: "Do a hard thing.", rarityPct: 12 });
  await add(gameId, { name: "Mid Win", description: "Do a middling thing.", rarityPct: 33 });
  await add(gameId, { name: "Easy Win", description: "Do the easy thing.", rarityPct: 81 });
  await add(gameId, { name: "Got Ultra", description: "Already done, and rare.", rarityPct: 2.5, status: "Unlocked", unlockedOn: "2026-12-01" });
  await add(gameId, { name: "Got Easy", description: "Already done.", rarityPct: 90, status: "Unlocked", unlockedOn: "2026-11-01" });
  await add(otherId, { name: "Elsewhere", description: "In another game.", rarityPct: 50 });
});
test.afterEach(async ({ page }) => {
  for (const id of [gameId, otherId]) if (id) await page.request.delete(`api/games/${id}`, { headers: HEADERS });
});

const names = (page: Page) => page.locator(".ao-row .ao-open").allTextContents();

test("open from the drawer, default filter and sort, remembered per game", async ({ page }) => {
  await page.goto(`achievements?game=${gameId}`);
  await page.getByRole("tab", { name: /^Achievements/ }).click();
  await page.getByRole("button", { name: "Open full view" }).click();
  await expect(page).toHaveURL(/tab=one/);
  await expect(page).toHaveURL(new RegExp(`gameId=${gameId}`));
  await expect(page.getByRole("heading", { name: TITLE, level: 2 })).toBeVisible();
  await expect(page.getByTestId("one-progress")).toHaveText("2 of 6 unlocked, 33%");

  // Locked, most common first.
  await expect(page.getByRole("button", { name: /^Locked 4$/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Most common" })).toHaveAttribute("aria-pressed", "true");
  expect(await names(page)).toEqual(["Easy Win", "Mid Win", "Rare Win", "Ultra Win"]);
  // Locked rows say so in words, not just colour.
  await expect(page.locator(".ao-row").first().locator(".ao-state")).toHaveText("Locked");

  // Facts.
  await expect(page.locator(".ao-fact", { hasText: "Rarest you have" })).toContainText("Got Ultra");
  await expect(page.locator(".ao-fact", { hasText: "Easiest left" })).toContainText("Easy Win");
  await expect(page.locator(".ao-fact", { hasText: "You have under 5%" })).toContainText("1");

  // Change the filter and sort; they come back after a reload.
  await page.getByRole("button", { name: /^All 6$/ }).click();
  await page.getByRole("button", { name: "Rarest", exact: true }).click();
  expect((await names(page)).slice(0, 3)).toEqual(["Ultra Win", "Got Ultra", "Rare Win"]);
  await page.reload();
  await expect(page.getByRole("button", { name: /^All 6$/ })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Rarest", exact: true })).toHaveAttribute("aria-pressed", "true");

  // Search over name and description.
  await page.getByRole("searchbox", { name: "Search achievements" }).fill("middling");
  expect(await names(page)).toEqual(["Mid Win"]);
  await page.getByRole("searchbox", { name: "Search achievements" }).fill("");

  // Click a rarity band: it filters, and clicking again clears it.
  await page.getByRole("button", { name: /^Ultra rare/ }).click();
  expect(await names(page)).toEqual(["Ultra Win", "Got Ultra"]);
  await expect(page.getByRole("button", { name: /^Ultra rare/ })).toContainText("1 / 2");
  await page.getByRole("button", { name: /^Ultra rare/ }).click();
  await expect(page.locator(".ao-row")).toHaveCount(6);
});

test("switch game, single view with prev and next, star with undo, notes", async ({ page }) => {
  await page.goto(`achievements?tab=one&gameId=${gameId}`);
  await expect(page.getByRole("heading", { name: TITLE, level: 2 })).toBeVisible();

  await page.getByRole("button", { name: "Switch game" }).click();
  const dlg = page.getByRole("dialog", { name: "Switch game" });
  await dlg.getByRole("searchbox", { name: "Search games with achievements" }).fill("Other Game");
  await dlg.getByRole("option", { name: new RegExp(OTHER) }).getByRole("button").click();
  await expect(page.getByRole("heading", { name: OTHER, level: 2 })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`gameId=${otherId}`));
  await page.goBack();
  await expect(page.getByRole("heading", { name: TITLE, level: 2 })).toBeVisible();

  // Single view: details, then Right and Left keys walk the list (Locked, most common).
  await page.getByRole("button", { name: "Easy Win: open details" }).click();
  const one = page.getByRole("dialog", { name: "Easy Win" });
  await expect(one.getByText("Locked", { exact: true })).toBeVisible();
  await expect(one.getByText("Do the easy thing.")).toBeVisible();
  await expect(one).toContainText("81%");
  await expect(one).toContainText("Common");
  await expect(one.getByText("1 of 4")).toBeVisible();
  await expect(one.getByRole("button", { name: "Previous achievement" })).toBeDisabled();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("dialog", { name: "Mid Win" })).toBeVisible();
  await page.getByRole("button", { name: "Next achievement" }).click();
  await expect(page.getByRole("dialog", { name: "Rare Win" })).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("dialog", { name: "Mid Win" })).toBeVisible();

  // Hand-added achievements can be marked unlocked in the single view, and it undoes.
  await page.getByRole("button", { name: "Mark unlocked" }).click();
  // The result and Undo show inside the dialog (a modal dialog blocks clicks on the toast stack).
  const msg = page.getByTestId("ach-detail-msg");
  await expect(msg).toContainText("Mid Win unlocked.");
  await msg.getByRole("button", { name: "Undo" }).click();
  await expect(msg).toContainText("Undone.");
  await expect(page.getByRole("button", { name: "Mark unlocked" })).toBeVisible();

  // Notes save on blur and undo.
  const notes = page.getByRole("textbox", { name: "Your notes" });
  await notes.fill("Needs the boat");
  await notes.blur();
  await expect(msg).toContainText("Saved your note on Mid Win.");
  const list = (await (await page.request.get(`api/achievements?gameId=${gameId}`)).json()) as { name: string; notes: string | null }[];
  expect(list.find((a) => a.name === "Mid Win")?.notes).toBe("Needs the boat");
  await msg.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => ((await (await page.request.get(`api/achievements?gameId=${gameId}`)).json()) as { name: string; notes: string | null }[]).find((a) => a.name === "Mid Win")?.notes).toBeNull();

  // Star in the single view: it shows in the side panel's Going for, and undoes.
  await page.getByRole("dialog", { name: "Mid Win" }).getByRole("button", { name: "Go for Mid Win" }).click();
  await expect(msg).toContainText("Going for Mid Win.");
  await page.keyboard.press("Escape");
  await expect(page.locator(".ao-going")).toContainText("Mid Win");
  await page.getByRole("button", { name: /^Going for 1$/ }).click();
  expect(await names(page)).toEqual(["Mid Win"]);
  // Undo from the side panel's row: open it again and undo in the dialog.
  await page.getByRole("button", { name: "Mid Win: open details" }).click();
  await page.getByRole("dialog", { name: "Mid Win" }).getByRole("button", { name: "Go for Mid Win" }).click();
  await expect(page.getByTestId("ach-detail-msg")).toContainText("no longer a target");
  await page.getByTestId("ach-detail-msg").getByRole("button", { name: "Undo" }).click();
  await expect(page.getByTestId("ach-detail-msg")).toContainText("Undone.");
  await page.keyboard.press("Escape");
  await expect(page.locator(".ao-going")).toContainText("Mid Win");
});

test("hidden achievements: secret text, spoiler blur and the Settings toggle", async ({ page }) => {
  await page.route("**/api/achievements?gameId=*", async (route) => {
    const res = await route.fetch();
    const rows = (await res.json()) as { name: string; description: string | null; hidden?: boolean }[];
    for (const r of rows) {
      if (r.name === "Ultra Win") r.hidden = true; // has text
      if (r.name === "Rare Win") {
        r.hidden = true;
        r.description = null; // Steam gave nothing
      }
    }
    await route.fulfill({ response: res, json: rows });
  });
  await page.goto(`achievements?tab=one&gameId=${gameId}`);
  await page.getByRole("button", { name: /^All 6$/ }).click();
  const rare = page.locator(".ao-row", { hasText: "Rare Win" });
  await expect(rare).toContainText("Hidden achievement");
  await expect(rare).toContainText("Steam keeps the description secret until it's unlocked");
  await expect(rare.getByRole("button", { name: /Reveal/ })).toHaveCount(0);

  const ultra = page.locator(".ao-row", { hasText: "Ultra Win" });
  await expect(ultra.locator(".ao-spoil")).toHaveCount(1);
  await ultra.getByRole("button", { name: "Reveal the description of Ultra Win" }).click();
  await expect(ultra.locator(".ao-spoil")).toHaveCount(0);
  await expect(ultra).toContainText("Do the hardest thing.");

  // Every row keeps a description line: no gap.
  for (const row of await page.locator(".ao-row").all()) await expect(row.locator(".ao-desc")).toHaveCount(1);

  // The Settings switch shows hidden descriptions everywhere.
  await page.goto("settings#achievements");
  await page.getByRole("switch", { name: "Show hidden achievement descriptions" }).check();
  await page.goto(`achievements?tab=one&gameId=${gameId}`);
  await page.getByRole("button", { name: /^All 6$/ }).click();
  await expect(page.locator(".ao-spoil")).toHaveCount(0);
  await expect(page.locator(".ao-row", { hasText: "Ultra Win" })).toContainText("Do the hardest thing.");
  await page.evaluate(() => localStorage.removeItem("gt.ach.showHidden"));
});

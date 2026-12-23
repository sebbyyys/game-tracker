/**
 * Round 9: the "?" shortcuts overlay, Add game's "Add to" choice (one Undo takes the game back out), the Wrapped
 * share card download (now from the share window). Real dev app; every change is undone. Needs AUTH_MODE=none, or
 * E2E_PASSWORD.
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
const counts = async (page: Page) => (await (await page.request.get("api/counts")).json()) as { backlog: number; playing: number; wishlist: number };

test("? opens the shortcuts list, and not while typing", async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Dashboard", level: 1 })).toBeVisible();
  // The app may still be settling right after load; press again until the overlay opens.
  await expect(async () => {
    await page.keyboard.press("?");
    await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible({ timeout: 1000 });
  }).toPass();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeHidden();
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Search" }).fill("?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("combobox", { name: "Search" })).toBeHidden();
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox", { name: "Search" }).fill("shortcuts");
  await expect(page.getByRole("option", { name: /Keyboard shortcuts/ }).first()).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
});

for (const [choice, key] of [["Now playing", "playing"], ["Wishlist", "wishlist"]] as const) {
  test(`Add game to ${choice} goes there and one Undo removes it`, async ({ page }) => {
    await signIn(page);
    const before = await counts(page);
    await page.goto("backlog?add=1");
    const dlg = page.getByRole("dialog", { name: "Add game" });
    await dlg.getByRole("button", { name: choice, exact: true }).click();
    await expect(dlg.getByText(choice === "Wishlist" ? "It goes to your wishlist" : "It goes to now playing")).toBeVisible();
    await dlg.getByRole("button", { name: "Enter details by hand" }).click();
    await dlg.getByLabel("Title").fill("Zz Round9 Test Game");
    await dlg.getByRole("button", { name: "Add game" }).click();
    await expect(page.getByText(/Zz Round9 Test Game added to/)).toBeVisible();
    const after = await counts(page);
    if (key === "playing") expect(after.playing).toBe(before.playing + 1);
    else expect(after.wishlist).toBe(before.wishlist + 1);
    await page.getByRole("button", { name: "Undo" }).first().click();
    await expect.poll(async () => (await counts(page)).playing + (await counts(page)).wishlist + (await counts(page)).backlog).toBe(before.playing + before.wishlist + before.backlog);
    expect((await counts(page)).playing).toBe(before.playing);
  });
}

test("Wrapped downloads a PNG share card", async ({ page }) => {
  await signIn(page);
  await page.goto("wrapped");
  // The story opens first; the one-page view has the Share button.
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const share = page.locator("dialog[open]").filter({ has: page.getByRole("heading", { name: "Share" }) });
  const [dl] = await Promise.all([page.waitForEvent("download"), share.getByRole("button", { name: "Download" }).click()]);
  expect(dl.suggestedFilename()).toMatch(/^\d{4}-(wall|summary)-post\.png$/);
});

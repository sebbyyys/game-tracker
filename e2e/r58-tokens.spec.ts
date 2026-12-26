/**
 * Settings → API and about → Read-only tokens: make one, copy it (it is shown once), use it as a dashboard would (no
 * cookies, only the header), see it listed, remove it; and the phone width.
 */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { openSettings } from "./settings-helpers.ts";

test.use({ viewport: { width: 1440, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] });
test.describe.configure({ mode: "serial" });
const H = { "x-gt-client": "e2e" };
const stamp = Date.now();
const name = `R58 dashboard ${stamp}`;
const title = `R58 game ${stamp}`;
const TOKEN = /^gtr_[A-Za-z0-9_-]{43}$/;
let gameId = 0;

const tokens = async (request: APIRequestContext) => ((await (await request.get("api/tokens")).json()) as { tokens: { id: number; name: string }[] }).tokens;

test.beforeAll(async ({ request }) => {
  const res = await request.post("api/games", { headers: H, data: { title, owned: true } });
  expect(res.ok(), await res.text()).toBe(true);
  gameId = (await res.json()).result.id;
});

test.afterAll(async ({ request }) => {
  for (const t of await tokens(request)) if (t.name.includes(String(stamp))) await request.delete(`api/tokens/${t.id}`, { headers: H });
  await request.delete(`api/games/${gameId}`, { headers: H });
});

const dialog = (page: Page) => page.getByRole("dialog", { name: "Make a token" });
const opener = (page: Page) => page.getByRole("button", { name: "Make a token" });
const rows = (page: Page) => page.getByRole("list", { name: "Read-only tokens" }).getByRole("listitem");

async function make(page: Page, tokenName: string) {
  await opener(page).click();
  const field = dialog(page).getByRole("textbox", { name: "Name" });
  await expect(field).toBeFocused();
  await field.fill(tokenName);
  await field.press("Enter");
  const shown = dialog(page).getByRole("textbox", { name: "Token" });
  await expect(shown).toHaveValue(TOKEN);
  return shown.inputValue();
}

test("make a token, copy it once, read with it, then remove it", async ({ page, request }) => {
  await openSettings(page, "api");
  const token = await make(page, name);
  await expect(dialog(page)).toContainText("Copy it now. It isn't shown again.");
  const copy = dialog(page).getByRole("button", { name: "Copy", exact: true });
  await expect(copy).toBeFocused();
  await expect(copy).toHaveAccessibleDescription("Copy it now. It isn't shown again.");
  await copy.click();
  await expect(page.locator(".toasts")).toContainText("Copied the token.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(token);

  // Closing with Esc takes it out of the page, and focus goes back where it was.
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await expect(opener(page)).toBeFocused();
  await expect.poll(async () => (await page.content()).includes(token)).toBe(false);
  await opener(page).click();
  await expect(dialog(page).getByRole("textbox", { name: "Name" })).toHaveValue("");
  await expect(dialog(page).getByRole("textbox", { name: "Token" })).toHaveCount(0);
  await dialog(page).getByRole("button", { name: "Close" }).click();

  const auth = { authorization: `Bearer ${token}` };
  expect((await request.get("api/counts", { headers: auth })).status()).toBe(200);
  expect((await request.patch(`api/games/${gameId}`, { headers: { ...auth, ...H }, data: { title: "R58 changed" } })).status()).toBe(403);
  expect((await request.get("api/settings", { headers: auth })).status()).toBe(403);
  expect((await (await request.get(`api/games/${gameId}`)).json()).game.title).toBe(title);

  await page.reload();
  const row = rows(page).filter({ hasText: name });
  await expect(row).toContainText(new RegExp(`ends in ${token.slice(-4)} · Made \\d{1,2} \\w+ \\d{4} · Last used today`));
  expect(await page.content()).not.toContain(token);

  await row.getByRole("button", { name: `Remove ${name}` }).click();
  const confirm = page.getByRole("group", { name: `Remove ${name}` });
  await expect(confirm).toContainText("Whatever uses it stops working.");
  await expect(confirm.getByRole("button", { name: "Keep it" })).toBeFocused();
  await confirm.getByRole("button", { name: "Keep it" }).click();
  await expect(row.getByRole("button", { name: `Remove ${name}` })).toBeFocused();
  await row.getByRole("button", { name: `Remove ${name}` }).click();
  await confirm.getByRole("button", { name: "Remove token" }).click();
  await expect(page.locator(".toasts")).toContainText(`Removed the token ${name}.`);
  await expect(rows(page).filter({ hasText: name })).toHaveCount(0);
  await expect(opener(page)).toBeFocused();
  expect((await request.get("api/counts", { headers: auth })).status()).toBe(401);
});

test("a taken name says so, and copying works on a plain http address", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, "isSecureContext", { value: false }));
  await openSettings(page, "api");
  const token = await make(page, `R58 plain ${stamp}`);
  await page.evaluate(() => navigator.clipboard.writeText("something else"));
  const copy = dialog(page).getByRole("button", { name: "Copy", exact: true });
  await copy.click();
  await expect(page.locator(".toasts")).toContainText("Copied the token.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(token);
  await expect(copy).toBeFocused();
  await dialog(page).getByRole("button", { name: "Done" }).click();
  await expect(rows(page).filter({ hasText: `R58 plain ${stamp}` })).toContainText("Never used");

  await opener(page).click();
  await dialog(page).getByRole("textbox", { name: "Name" }).fill(`r58 PLAIN ${stamp}`);
  await dialog(page).getByRole("button", { name: "Make token" }).click();
  await expect(dialog(page).getByRole("alert")).toHaveText(`You already have a token called R58 plain ${stamp}.`);
});

test("on a phone nothing goes off the side", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const long = `R58${"w".repeat(24)}${stamp}`.slice(0, 40);
  await openSettings(page, "api");
  await make(page, long);
  expect(await dialog(page).locator(".db").evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
  for (const b of await dialog(page).locator(".db button").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(36);
  await dialog(page).getByRole("button", { name: "Done" }).click();
  await expect(dialog(page)).toBeHidden();
  const row = rows(page).filter({ hasText: long });
  await expect(row).toBeVisible();
  expect(await sideways()).toBe(0);
  await row.getByRole("button", { name: `Remove ${long}` }).click();
  await expect(page.getByRole("group", { name: `Remove ${long}` })).toBeVisible();
  expect(await sideways()).toBe(0);
  await context.close();
});

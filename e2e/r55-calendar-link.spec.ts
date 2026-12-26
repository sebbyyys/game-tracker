/**
 * Calendar → Releases → "Add to my calendar": the private link, the feed read as a calendar app reads it (no cookies, no
 * headers), a new link ending the old one, turning it off, the download and the phone sheet. Only the server's lookups set
 * exact release dates (no API does), so its two games get theirs by restoring a backup with the dates filled in.
 */
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] });
test.describe.configure({ mode: "serial" });
const H = { "x-gt-client": "e2e" };
const stamp = Date.now();
const titles = { wished: `R55 wished ${stamp}`, owned: `R55 owned ${stamp}` };
const ids: number[] = [];
const LINK = /^http:\/\/[^/]+(\/[^?]*)?\/api\/calendar\/feed\/[A-Za-z0-9_-]{43}\.ics$/;

test.beforeAll(async ({ request }) => {
  const { today } = await (await request.get("healthz")).json();
  const plus = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  for (const [title, owned] of [[titles.wished, false], [titles.owned, true]] as const) {
    const res = await request.post("api/games", { headers: H, data: { title, owned } });
    expect(res.ok(), await res.text()).toBe(true);
    ids.push((await res.json()).result.id);
  }
  const backup = await (await request.get("api/backup")).json();
  for (const g of backup.games) if (ids.includes(g.id)) Object.assign(g, { releaseDate: plus(30), releaseYear: Number(plus(30).slice(0, 4)) });
  const restored = await request.post("api/restore", { headers: H, data: backup });
  expect(restored.ok(), await restored.text()).toBe(true);
  await request.delete("api/calendar/link", { headers: H });
});

test.afterAll(async ({ request }) => {
  await request.delete("api/calendar/link", { headers: H });
  for (const id of ids) await request.delete(`api/games/${id}`, { headers: H });
});

const dialog = (page: Page) => page.getByRole("dialog", { name: "Release dates in your calendar" });
const field = (page: Page) => dialog(page).getByRole("textbox", { name: "Calendar link" });
const button = (page: Page, name: string) => dialog(page).getByRole("button", { name, exact: true });
async function openDialog(page: Page) {
  await page.goto("calendar?show=releases");
  await page.getByRole("button", { name: "Add to my calendar" }).click();
  await expect(dialog(page)).toBeVisible();
}
/** As a calendar app asks: Node's fetch sends no cookies and none of the app's headers. */
const subscribe = async (url: string) => {
  const res = await fetch(url);
  return { status: res.status, type: res.headers.get("content-type"), body: (await res.text()).replaceAll("\r\n ", "") };
};

let first = "";

test("make a link, copy it and subscribe to it", async ({ page }) => {
  await openDialog(page);
  await expect(dialog(page)).toContainText("Anyone with this link can see these titles and dates.");
  await button(page, "Create link").click();
  await expect(field(page)).toHaveValue(LINK);
  first = await field(page).inputValue();

  await button(page, "Copy link").click();
  await expect(page.locator(".toasts")).toContainText("Copied the link.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(first);
  await expect(dialog(page).getByRole("link", { name: "Open in calendar app" })).toHaveAttribute("href", first.replace(/^http/, "webcal"));

  const feed = await subscribe(first);
  expect(feed.status).toBe(200);
  expect(feed.type).toBe("text/calendar; charset=utf-8");
  expect(feed.body).toContain(`SUMMARY:${titles.wished} is out`);
  expect(feed.body).toContain(`SUMMARY:${titles.owned} is out`);

  // It is there again after a reload.
  await openDialog(page);
  await expect(field(page)).toHaveValue(first);
});

test("wishlist only changes the link and the download", async ({ page }) => {
  await openDialog(page);
  await button(page, "Wishlist only").click();
  await expect(field(page)).toHaveValue(`${first}?only=wishlist`);
  const feed = await subscribe(`${first}?only=wishlist`);
  expect(feed.body).toContain(titles.wished);
  expect(feed.body).not.toContain(titles.owned);

  const download = page.waitForEvent("download");
  await dialog(page).getByRole("link", { name: "Download file" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("game-releases.ics");
  const text = (await readFile(await file.path(), "utf8")).replaceAll("\r\n ", "");
  expect(text).toContain("BEGIN:VCALENDAR");
  expect(text).toContain(titles.wished);
  expect(text).not.toContain(titles.owned);
});

test("a new link ends the old one, and Turn off ends that one", async ({ page }) => {
  await openDialog(page);
  await button(page, "New link").click();
  await expect(dialog(page)).toContainText("The old link stops working in every calendar that uses it.");
  await button(page, "Cancel").click();
  await expect(field(page)).toHaveValue(first);

  await button(page, "New link").click();
  await button(page, "Make a new link").click();
  await expect(field(page)).not.toHaveValue(first);
  const second = await field(page).inputValue();
  expect(second).toMatch(LINK);
  expect((await subscribe(first)).status).toBe(404);
  expect((await subscribe(second)).status).toBe(200);

  await button(page, "Turn off").click();
  await expect(dialog(page)).toContainText("The link stops working in every calendar that uses it.");
  await button(page, "Turn off link").click();
  await expect(button(page, "Create link")).toBeVisible();
  await expect(field(page)).toHaveCount(0);
  expect((await subscribe(second)).status).toBe(404);
});

test("copying works without navigator.clipboard, as on a plain http address", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, "isSecureContext", { value: false }));
  await openDialog(page);
  await button(page, "Create link").click();
  await expect(field(page)).toHaveValue(LINK);
  await page.evaluate(() => navigator.clipboard.writeText("something else"));
  await button(page, "Copy link").click();
  await expect(page.locator(".toasts")).toContainText("Copied the link.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await field(page).inputValue());
  // Still in the dialog, not behind it.
  await expect(button(page, "Copy link")).toBeFocused();
});

test("on a phone it is a sheet with nothing off the side", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await openDialog(page);
  await expect(field(page)).toBeVisible();
  await expect.poll(async () => Math.round((await dialog(page).boundingBox())!.y + (await dialog(page).boundingBox())!.height)).toBe(844);
  const box = (await dialog(page).boundingBox())!;
  expect(box.width).toBe(390);
  expect(await dialog(page).locator(".db").evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
  for (const b of await dialog(page).locator(".db :is(button, a.btn)").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(36);
  await context.close();
});

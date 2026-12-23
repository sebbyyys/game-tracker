/** Phones: Log time ready to type, big enough targets, the folded Now playing and Pick controls, installed-app rules and shortcuts. */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { SETTINGS_PATHS } from "./settings-helpers.ts";
import { setProgress } from "./progress-helpers.ts";

const HEADERS = { "x-gt-client": "1" };
const STAMP = Date.now() % 100_000;
const LOOKS = ["classic", "midnight", "lamplight", "handheld"] as const;
let made: number[] = [];

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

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

const post = async (page: Page, url: string, data: object) => {
  const res = await page.request.post(url, { headers: HEADERS, data });
  expect(res.ok(), `${url}: ${res.status()}`).toBeTruthy();
  return (await res.json()).result;
};
/** A made-up game on the go. */
async function onTheGo(page: Page, name: string) {
  const title = `AAA ${name} ${STAMP}`;
  const id = (await post(page, "api/games", { title })).id as number;
  made.push(id);
  const pt = (await post(page, `api/games/${id}/start`, { target: "Main" })).playthrough.id as number;
  return { id, title, pt };
}
async function use(page: Page, style: string) {
  await page.addInitScript((s) => localStorage.setItem("gt-style", s), style);
}

/** With several games on the go the sheet asks which one first. */
async function pickIn(sheet: Locator, title: string) {
  const row = sheet.getByRole("button", { name: title });
  await expect(row.or(sheet.getByLabel("How long"))).toBeVisible();
  if (await row.isVisible()) await row.click();
}

const noChips = (page: Page) => expect(page.getByRole("button", { name: /^(\+\s?|Add )?(15m|30m|1h|2h)( to .+)?$/ })).toHaveCount(0);

test.beforeEach(async ({ page }) => {
  await signIn(page);
});
test.afterEach(async ({ page }) => {
  for (const id of made.splice(0)) await page.request.delete(`api/games/${id}`, { headers: HEADERS });
});

for (const style of LOOKS) {
  test(`Log time opens ready to type, with no quick chips (${style})`, async ({ page }) => {
    const g = await onTheGo(page, `Type ${style}`);
    await use(page, style);

    // The bottom bar's "+".
    await page.goto("backlog");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.getByRole("menuitem", { name: "Log time" }).click();
    const sheet = page.getByRole("dialog", { name: "Log time" });
    await pickIn(sheet, g.title);
    await expect(sheet.getByLabel("How long")).toBeFocused();
    await expect(sheet.locator(".chip")).toHaveCount(0);
    await noChips(page);
    await sheet.getByLabel("How long").fill("1h 30m");
    await page.keyboard.press("Enter");
    await expect(sheet).toHaveCount(0);
    await expect(page.locator(".toast", { hasText: g.title })).toBeVisible();

    // The game's panel: "How long" comes before "Day played" for the cursor.
    await page.goto(`backlog?game=${g.id}`);
    const panel = page.getByRole("dialog", { name: g.title });
    await panel.getByRole("button", { name: "Log time", exact: true }).first().click();
    await expect(page.getByRole("textbox", { name: "How long" })).toBeFocused();
    await noChips(page);
  });
}

test("fields are 16px and controls 44px tall, in every look", async ({ page }) => {
  test.setTimeout(150_000);
  await onTheGo(page, "Taps");
  for (const style of LOOKS) {
    await use(page, style);
    for (const path of ["backlog", "completed", "wishlist", "calendar", ...SETTINGS_PATHS, "activity", "?pick=1"]) {
      await page.goto(path);
      await expect(page.locator("main h1").first()).toBeAttached();
      if (path.includes("#")) await expect(page.locator(".st-topic:not([hidden])")).toBeVisible();
      await page.waitForLoadState("networkidle");
      const bad = await page.evaluate(() => {
        const shown = (el: Element) => el.checkVisibility({ visibilityProperty: true }) && el.getBoundingClientRect().width > 0;
        const name = (el: Element) => `${el.tagName}.${el.className} ${el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 30)}`;
        const small = [...document.querySelectorAll<HTMLElement>("input:not([type=checkbox], [type=radio], [type=range], [type=color], [type=file], [type=hidden]), select, textarea")]
          .filter(shown)
          .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16)
          .map((el) => `font ${name(el)}`);
        const short = [...document.querySelectorAll<HTMLElement>(".seg-ctl button, .wl-seg button, .wl-chip, .sv-chip, select, .sel-btn")]
          .filter(shown)
          .filter((el) => el.getBoundingClientRect().height < 43.5)
          .map((el) => `height ${name(el)}`);
        return [...small, ...short];
      });
      expect(bad, `${path} in ${style}`).toEqual([]);
    }
  }
});

test("Now playing shows the first game first; the controls are one View button", async ({ page }) => {
  // "Show time left" is only in the View sheet while progress is on.
  const before = await setProgress(page, true);
  await onTheGo(page, "View one");
  await onTheGo(page, "View two");
  await page.goto("playing");
  const view = page.getByRole("button", { name: "View", exact: true });
  await expect(view).toBeVisible();
  await expect(page.getByRole("group", { name: "Show finishable or ongoing games" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Select", exact: true })).toHaveCount(0);
  const card = page.locator("main .hero, main .pl-item, main article").first();
  await expect(card).toBeVisible();
  expect((await card.boundingBox())!.y).toBeLessThan(260);

  await view.click();
  const sheet = page.getByRole("dialog", { name: "View" });
  await expect(sheet.getByRole("group", { name: "Show finishable or ongoing games" })).toBeVisible();
  await expect(sheet.getByText("Sort", { exact: true })).toBeVisible();
  await expect(sheet.getByText("Show time left")).toBeVisible();
  await setProgress(page, before);
  await sheet.getByRole("button", { name: "Select", exact: true }).click();
  await expect(sheet).toHaveCount(0);
  await page.getByRole("button", { name: "Done selecting" }).click();
  await expect(page.getByRole("button", { name: "Done selecting" })).toHaveCount(0);
});

test("Pick for tonight puts the suggestion first and folds the filters", async ({ page }) => {
  await onTheGo(page, "Pick");
  await page.goto("./?pick=1");
  const sheet = page.getByRole("dialog", { name: "Pick for tonight" });
  const toggle = sheet.getByRole("button", { name: "Change filters" });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(sheet.getByText("How much time do you have?")).toHaveCount(0);
  const first = sheet.locator(".pk-card").first();
  await expect(first).toBeVisible();
  await expect(first).toBeInViewport();
  await noChips(page);
  await toggle.click();
  await expect(sheet.getByText("How much time do you have?")).toBeVisible();
});

test("installed app: no pull to refresh or tap flash, safe areas reach the edges", async ({ page }) => {
  await page.goto("backlog");
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute("content", /viewport-fit=cover/);
  const css = await page.evaluate(() => {
    const s = getComputedStyle(document.documentElement);
    return { y: s.overscrollBehaviorY, tap: s.getPropertyValue("-webkit-tap-highlight-color") };
  });
  expect(css.y).toBe("contain");
  expect(css.tap.replaceAll(" ", "")).toMatch(/^(transparent|rgba\(0,0,0,0\))$/);
  // The page behind an open sheet stays put.
  await page.goto("./?pick=1");
  await expect(page.getByRole("dialog", { name: "Pick for tonight" })).toBeVisible();
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY)).toBe("hidden");
});

test("the app icon's Log time shortcut opens Log time, and closing it drops the parameter", async ({ page }) => {
  const g = await onTheGo(page, "Shortcut");
  const manifest = await (await page.request.get("manifest.webmanifest")).json();
  expect(manifest.shortcuts.map((s: { url: string }) => s.url)).toContain("./?do=log");

  await page.goto("./?do=log");
  const sheet = page.getByRole("dialog", { name: "Log time" });
  await pickIn(sheet, g.title);
  await expect(sheet.getByLabel("How long")).toBeFocused();
  await sheet.getByRole("button", { name: "Cancel" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page).not.toHaveURL(/do=log/);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(sheet).toHaveCount(0);
});

/** Phone gestures: the game sheet's bar and two heights, swiping list rows, "Select" before checkboxes, and search docked at the bottom. */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { startSelecting } from "./backlog-helpers.ts";

const HEADERS = { "x-gt-client": "1" };
const STAMP = Date.now() % 100_000;
const PHONE = { width: 390, height: 844 };
let made: number[] = [];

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

async function game(page: Page, name: string, more: object = {}) {
  const title = `AAA r31 ${name} ${STAMP}`;
  const id = (await post(page, "api/games", { title, ...more })).id as number;
  made.push(id);
  return { id, title };
}

const read = async (page: Page, id: number) => {
  const d = await (await page.request.get(`api/games/${id}`)).json();
  return { status: d.game.status as string, owned: d.game.owned as boolean, playedMin: (d.playthroughs as { playedMin: number }[]).reduce((s, p) => s + p.playedMin, 0) };
};

/** A finger, through the protocol: Playwright's own touchscreen can only tap. */
async function drag(page: Page, from: { x: number; y: number }, by: { x?: number; y?: number }) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
  for (let i = 1; i <= 8; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x + ((by.x ?? 0) * i) / 8, y: from.y + ((by.y ?? 0) * i) / 8 }] });
    await page.waitForTimeout(25);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

const box = async (l: Locator) => (await l.boundingBox())!;
const sheet = (page: Page) => page.locator(".dw-root:not(.dw-ghost) .drawer.dw");
const row = (page: Page, id: number) => page.locator(`ul.cl li.cr[data-game-id="${id}"]`);
const undo = async (page: Page, text: string | RegExp) => {
  const toast = page.locator(".toast", { hasText: text });
  await expect(toast).toBeVisible();
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".toast", { hasText: /Undone[.:]/ })).toBeVisible();
};

/** Swipes a row sideways from its middle, once it has settled in the middle of the screen. */
async function swipe(page: Page, target: Locator, dx: number, fromX = 195) {
  await target.evaluate((e) => e.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(300);
  const b = await box(target);
  await drag(page, { x: fromX, y: b.y + b.height / 2 }, { x: dx });
  await page.waitForTimeout(400); // let it settle: a tap on a moving button makes Playwright scroll, which shuts the row
}

test.beforeEach(async ({ page }) => {
  await signIn(page);
});
test.afterEach(async ({ page }) => {
  for (const id of made.splice(0)) await page.request.delete(`api/games/${id}`, { headers: HEADERS });
});

test.describe("phone", () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true });

  test("the game sheet keeps its actions at the bottom, has two heights and closes by pulling or Back", async ({ page }) => {
    const g = await game(page, "Sheet");
    await post(page, `api/games/${g.id}/start`, { target: "Main" });
    await page.goto("backlog");
    await page.goto(`backlog?game=${g.id}`);
    await expect(sheet(page).locator(".dw-tabs")).toBeVisible();
    await page.waitForTimeout(600); // the sheet slides in

    const bar = sheet(page).locator(".dw-bar");
    for (const name of ["Mark complete", "Log time", "More"]) await expect(bar.getByRole("button", { name, exact: true })).toBeVisible();
    const b = await box(bar);
    expect(b.y + b.height).toBeCloseTo(PHONE.height, 0);
    for (const button of await bar.getByRole("button").all()) expect((await box(button)).height).toBeGreaterThanOrEqual(44);

    await expect(sheet(page)).toHaveAttribute("data-detent", "full");
    const header = async () => {
      const h = await box(sheet(page).locator(".dw-meta"));
      return { x: 150, y: h.y + h.height / 2 };
    };
    await drag(page, await header(), { y: 200 }); // by the header, not the handle
    await expect(sheet(page)).toHaveAttribute("data-detent", "half");
    await page.waitForTimeout(500);
    expect((await box(sheet(page))).height).toBeCloseTo(PHONE.height * 0.58, -1);
    const low = await box(bar);
    expect(low.y + low.height).toBeCloseTo(PHONE.height, 0);

    await drag(page, await header(), { y: -120 });
    await expect(sheet(page)).toHaveAttribute("data-detent", "full");
    await page.waitForTimeout(500);
    await drag(page, await header(), { y: 200 });
    await expect(sheet(page)).toHaveAttribute("data-detent", "half");
    await page.waitForTimeout(500);
    await drag(page, await header(), { y: 260 });
    await expect(page).not.toHaveURL(/game=/);

    await page.goto("backlog");
    await page.goto(`backlog?game=${g.id}`);
    await expect(sheet(page).locator(".dw-tabs")).toBeVisible();
    await page.goBack();
    await expect(sheet(page)).toHaveCount(0);
  });

  test("Log time in the sheet of a game not started yet starts it, and one Undo takes both back", async ({ page }) => {
    const g = await game(page, "Sheetlog");
    await page.goto(`backlog?game=${g.id}`);
    await sheet(page).locator(".dw-bar").getByRole("button", { name: "Log time" }).tap();
    const dialog = page.getByRole("dialog", { name: "Log time" });
    await dialog.getByLabel("How long").fill("30m");
    await dialog.getByRole("button", { name: "Log time" }).tap();
    await expect.poll(() => read(page, g.id)).toMatchObject({ status: "playing", playedMin: 30 });
    await undo(page, "moved to Now playing");
    await expect.poll(() => read(page, g.id)).toMatchObject({ status: "backlog", playedMin: 0 });
  });

  test("swiping a backlog row starts or logs; scrolling and the screen edges are left alone", async ({ page }) => {
    const g = await game(page, "Swipe");
    await page.goto("backlog");
    const r = row(page, g.id);
    await expect(r).toBeVisible();

    await swipe(page, r, -140, 380); // from the edge: the phone's Back gesture
    await expect(r.locator(".cr-act")).toHaveCount(0);
    await r.evaluate((e) => e.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(300);
    const b = await box(r);
    await drag(page, { x: 195, y: b.y + b.height / 2 }, { x: 30, y: -160 }); // mostly up: a scroll
    await expect(r.locator(".cr-act")).toHaveCount(0);

    await swipe(page, r, 140);
    // The card has its own play button too: this is the one the swipe uncovered.
    await expect(r.locator(".cr-act.start")).toBeVisible();
    await expect(r.locator(".cr-act.start")).toHaveAccessibleName(`Start playing ${g.title}`);
    await expect(page).not.toHaveURL(/game=/);
    await page.locator("h1").first().evaluate((e) => e.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
    await expect(r.locator(".cr-act")).toBeHidden();

    await swipe(page, r, -140);
    await r.getByRole("button", { name: `Log time on ${g.title}` }).tap();
    const dialog = page.getByRole("dialog", { name: "Log time" });
    await dialog.getByLabel("How long").fill("1h 30m");
    await dialog.getByRole("button", { name: "Log time" }).tap();
    await expect.poll(() => read(page, g.id)).toMatchObject({ status: "playing", playedMin: 90 });
    await undo(page, "moved to Now playing");
    await expect.poll(() => read(page, g.id)).toMatchObject({ status: "backlog", playedMin: 0 });
  });

  test("the backlog row menu logs time and completes", async ({ page }) => {
    const g = await game(page, "Menu");
    await page.goto("backlog");
    await row(page, g.id).getByRole("button", { name: `More actions for ${g.title}` }).tap();
    await expect(page.getByRole("menuitem", { name: "Log time" })).toBeVisible();
    await page.getByRole("menuitem", { name: "Mark complete" }).tap();
    await expect(page.getByRole("dialog", { name: /complete/i })).toBeVisible();
  });

  test("swiping a wishlist row moves it to the backlog with Undo; a completed row offers Play again", async ({ page }) => {
    const wish = await game(page, "Wish", { owned: false });
    const done = await game(page, "Done");
    await post(page, `api/games/${done.id}/complete`, { score: 8 });

    await page.goto("wishlist");
    await swipe(page, row(page, wish.id), -140);
    await row(page, wish.id).getByRole("button", { name: `Move to backlog: ${wish.title}` }).tap();
    await expect.poll(() => read(page, wish.id)).toMatchObject({ owned: true });
    await undo(page, "as bought");
    await expect.poll(() => read(page, wish.id)).toMatchObject({ owned: false });

    await page.goto("completed?style=classic");
    await swipe(page, row(page, done.id), -140);
    await row(page, done.id).getByRole("button", { name: `Play again: ${done.title}` }).tap();
    await expect(page.getByRole("dialog")).toContainText(done.title);
  });

  test("checkboxes wait for Select, then a tap on a row ticks it", async ({ page }) => {
    const g = await game(page, "Tick");
    await page.goto("backlog");
    const r = row(page, g.id);
    await expect(r).toBeVisible();
    await expect(page.locator("ul.cl input[type=checkbox]")).toHaveCount(0);
    await startSelecting(page);
    await r.getByRole("button", { name: g.title, exact: true }).tap(); // the title ticks too, while picking
    await expect(r.getByRole("checkbox")).toBeChecked();
    await expect(page).not.toHaveURL(/game=/);
    const bulk = page.getByRole("region", { name: "Edit selected rows" });
    await expect(bulk).toContainText("1 selected");
    await page.getByRole("button", { name: "Done selecting" }).tap();
    await expect(page.locator("ul.cl input[type=checkbox]")).toHaveCount(0);
    await expect(bulk).toHaveCount(0);
  });

  test("search keeps its field at the bottom, above the keyboard, and still logs typed time", async ({ page }) => {
    const g = await game(page, "Search");
    await post(page, `api/games/${g.id}/start`, { target: "Main" });
    // A stand-in for the on-screen keyboard: the visual viewport loses 320px.
    await page.addInitScript(() => {
      const vv = window.visualViewport!;
      let kb = 0;
      Object.defineProperty(vv, "height", { configurable: true, get: () => window.innerHeight - kb });
      (window as unknown as { keyboard: (h: number) => void }).keyboard = (h) => {
        kb = h;
        vv.dispatchEvent(new Event("resize"));
      };
    });
    await page.goto("backlog");
    await page.getByRole("button", { name: /^Search/ }).first().tap();
    const palette = page.getByRole("dialog", { name: "Search" });
    const input = palette.getByRole("combobox");
    await expect(input).toBeFocused();
    await expect(input).toHaveCSS("font-size", "16px");
    await expect(palette.locator(".pal-field kbd")).toBeHidden();
    await input.fill(`${g.title} 45m`);
    const offer = palette.getByRole("option", { name: new RegExp(`Log 0h 45m to ${g.title}`) });
    await expect(offer).toBeVisible();
    await page.evaluate(() => (window as unknown as { keyboard: (h: number) => void }).keyboard(320));
    await expect.poll(async () => Math.round((await box(palette)).y + (await box(palette)).height)).toBe(PHONE.height - 320);
    expect((await box(offer)).y).toBeLessThan((await box(input)).y);
    await offer.tap();
    await expect.poll(() => read(page, g.id)).toMatchObject({ playedMin: 45 });

    await page.getByRole("button", { name: /^Search/ }).first().tap();
    await palette.getByRole("button", { name: "Close", exact: true }).tap();
    await expect(palette).toBeHidden();
  });
});

test.describe("desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("its checkboxes come with View, then Select, and search stays as it was", async ({ page }) => {
    await game(page, "Desk");
    await page.goto("backlog?style=classic");
    await expect(page.locator("tbody tr[data-id]").first()).toBeVisible();
    await expect(page.locator("tbody input[type=checkbox]")).toHaveCount(0);
    await startSelecting(page);
    await expect(page.locator("tbody input[type=checkbox]").first()).toBeAttached();
    await page.getByRole("button", { name: "Done selecting" }).click();
    await expect(page.locator("tbody input[type=checkbox]")).toHaveCount(0);
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("dialog", { name: "Search" });
    await expect(palette.locator(".pal-field kbd")).toBeVisible();
    await expect(palette.getByRole("button", { name: "Close", exact: true })).toBeHidden();
    expect((await box(palette)).y).toBeLessThan(200);
  });
});

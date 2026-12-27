/**
 * Round 28 interface fixes, most of them on phones. Makes its own games through the API and deletes them afterwards.
 * Needs AUTH_MODE=none, or E2E_PASSWORD.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { startSelecting } from "./backlog-helpers.ts";

const HEADERS = { "x-gt-client": "1" };
const STAMP = Date.now() % 100_000; // short, so these titles are of ordinary length
const DESKTOP = { width: 1440, height: 900 };
const PHONES = [{ width: 390, height: 844 }, { width: 360, height: 740 }];
const STYLES = ["classic", "midnight"] as const;

let made: number[] = [];
let count = 0;

async function open(page: Page, path: string, style: (typeof STYLES)[number] = "classic") {
  await page.addInitScript((s) => {
    localStorage.setItem("gt-style", s);
    localStorage.setItem("gt-theme", "dark");
    // Midnight leaves the Now playing band off unless asked for.
    localStorage.setItem("gt.dashboard.layout.midnight", JSON.stringify({ order: [], vis: { nowplaying: true }, size: {} }));
  }, style);
  await page.goto(path);
}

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
async function game(page: Page, name: string, extra: object = {}) {
  const title = `${name} ${STAMP}-${++count}`;
  const id = (await post(page, "api/games", { title, ...extra })).id as number;
  made.push(id);
  return { id, title };
}
const start = (page: Page, id: number) => post(page, `api/games/${id}/start`, { target: "Main" });

test.beforeEach(async ({ page }) => signIn(page));
test.afterEach(async ({ page }) => {
  for (const id of made.splice(0)) await page.request.delete(`api/games/${id}`, { headers: HEADERS });
});

const box = async (l: Locator) => (await l.boundingBox())!;

/** A toast with no Undo: "Copy title" from a row's right-click menu (it waits for the menu to be gone). */
async function copyTitle(page: Page, id: number) {
  await page.locator(`[data-game-id="${id}"]`).first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Copy title" }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.waitForTimeout(800); // a second right-click sooner than this is taken for the same long press
}

for (const size of PHONES)
  test.describe(`${size.width}px phone`, () => {
    test.use({ viewport: size, hasTouch: true });

    for (const style of STYLES) {
      test(`the achievements page has no sideways scroll (${style})`, async ({ page }) => {
        const g = await game(page, "E2E r28 Sorted");
        for (const [name, rarityPct] of [["Ultra", 1.4], ["Rare", 12], ["Easy", 81]] as const) await post(page, "api/achievements", { gameId: g.id, name, rarityPct });
        await open(page, `./achievements?tab=one&gameId=${g.id}`, style);
        await expect(page.locator(".ao-sortrow")).toBeVisible();
        expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth])).toEqual([size.width, size.width]);
      });

      test(`drawer tabs answer over their full height and never sit under the close button (${style})`, async ({ page }) => {
        const g = await game(page, "E2E r28 Tabs");
        await start(page, g.id);
        const drawer = page.getByRole("dialog");
        const scroll = drawer.locator(".dw-scroll");
        const row = drawer.getByRole("tablist", { name: "Game details" });
        const close = drawer.getByRole("button", { name: "Close game details" });
        const tab = (name: string) => row.getByRole("tab", { name: new RegExp(`^${name}`) });
        /** On the Edit tab (the long one), scrolled until the tabs are pinned under the top strip. */
        const pin = async () => {
          await tab("Edit").click();
          await expect(drawer.locator(".ed-sec").first()).toBeVisible();
          await scroll.evaluate((e) => (e.scrollTop = 600));
          await expect.poll(async () => Math.abs((await box(row)).y - (await box(scroll)).y - (await box(drawer.locator(".dw-grab"))).height)).toBeLessThan(1);
        };
        await open(page, `./backlog?game=${g.id}`, style);
        // Every tab is on screen at once, and the row has nothing to scroll in either direction.
        await tab("Overview").waitFor();
        const fits = () => row.evaluate((e) => ({ x: e.scrollWidth - e.clientWidth, y: e.scrollHeight - e.clientHeight, off: [...e.querySelectorAll('[role="tab"]')].filter((t) => t.getBoundingClientRect().left < 0 || t.getBoundingClientRect().right > window.innerWidth).length }));
        expect(await fits()).toEqual({ x: 0, y: 0, off: 0 });
        await pin();
        expect(await fits()).toEqual({ x: 0, y: 0, off: 0 });
        // Pinned, the whole row is below the close button.
        expect((await box(row)).y).toBeGreaterThanOrEqual((await box(close)).y + (await box(close)).height);

        for (const name of ["Overview", "Edit", "Runs", "Play history", "Calendar", "Achievements"]) {
          const missed = await tab(name).evaluate((el) => {
            const r = el.getBoundingClientRect();
            return [r.top + 1, r.top + r.height / 2, r.bottom - 1].flatMap((y) => [0.2, 0.5, 0.8].filter((f) => !el.contains(document.elementFromPoint(r.left + r.width * f, y))));
          });
          expect(missed, name).toEqual([]);
          expect((await box(tab(name))).height, name).toBe(44);
        }
        // Real taps near the top and bottom edges.
        for (const [name, from] of [["Calendar", "top"], ["Achievements", "bottom"], ["Overview", "top"], ["Play history", "bottom"]] as const) {
          await pin();
          const b = await box(tab(name));
          await page.touchscreen.tap(b.x + b.width / 2, from === "top" ? b.y + 3 : b.y + b.height - 3);
          await expect(tab(name), `${name} from the ${from}`).toHaveAttribute("aria-selected", "true");
          await expect(drawer).toBeVisible();
        }
      });

      test(`dragging the drawer's handle down closes it, at the top and scrolled (${style})`, async ({ page }) => {
        const g = await game(page, "E2E r28 Handle");
        await start(page, g.id);
        const drawer = page.getByRole("dialog");
        const swipe = async () => {
          const h = await box(drawer.locator(".dw-grab"));
          const [x, y] = [h.x + h.width / 2, h.y + h.height / 2];
          const cdp = await page.context().newCDPSession(page);
          await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
          for (let i = 1; i <= 8; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + i * 30 }] });
          await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
          await cdp.detach();
        };
        /** The sheet has two heights: one pull takes it to half, the next closes it. */
        const pullAway = async () => {
          await swipe();
          await expect(page.locator(".drawer.dw")).toHaveAttribute("data-detent", "half");
          await page.waitForTimeout(500);
          await swipe();
        };
        await open(page, `./backlog?game=${g.id}`, style);
        await expect(drawer.locator(".dw-tabs")).toBeVisible();
        await page.waitForTimeout(500); // the sheet slides in
        await pullAway();
        await expect(page).not.toHaveURL(/game=/);

        await page.goto(`./backlog?game=${g.id}`);
        await drawer.getByRole("tab", { name: "Edit" }).click();
        await expect(drawer.locator(".ed-sec").first()).toBeVisible();
        await page.waitForTimeout(500);
        await drawer.locator(".dw-scroll").evaluate((e) => (e.scrollTop = 600));
        await pullAway();
        await expect(page).not.toHaveURL(/game=/);
      });

      test(`long titles in the Now playing band take two lines (${style})`, async ({ page }) => {
        const long = await game(page, "E2E r28 Warhammer 40,000");
        const longer = await game(page, "E2E r28 The Unreasonably Long Subtitled Adventure of the Last Lighthouse Keeper, Definitive Edition");
        for (const g of [long, longer]) await start(page, g.id);
        await open(page, "./", style);
        const title = (t: string) => page.locator(".pband .pr-title button", { hasText: t });
        for (const t of [long.title, longer.title]) {
          await expect(title(t)).toBeVisible();
          const m = await title(t).evaluate((e) => ({ h: e.clientHeight, w: e.clientWidth, sw: e.scrollWidth, lines: getComputedStyle(e).webkitLineClamp }));
          expect(m.lines).toBe("2");
          expect(m.h, t).toBeLessThanOrEqual(40);
          expect(m.sw, t).toBeLessThanOrEqual(m.w);
          expect(m.w, t).toBeGreaterThanOrEqual(150);
        }
        const whole = (t: string) => title(t).evaluate((e) => e.scrollHeight <= e.clientHeight);
        expect(await whole(long.title), "a title of ordinary length shows whole").toBe(true);
        expect(await whole(longer.title), "a very long one is cut after its second line").toBe(false);
      });

      test(`only the newest toast shows, above the bulk bar, and an Undo comes back (${style})`, async ({ page }) => {
        const a = await game(page, "E2E r28 Bulk A");
        const b = await game(page, "E2E r28 Bulk B");
        const other = await game(page, "E2E r28 Bystander");
        await page.clock.install();
        await open(page, "./backlog", style);
        await startSelecting(page); // the checkboxes come on request
        for (const g of [a, b]) await page.locator(`[data-game-id="${g.id}"]`).first().getByRole("checkbox").check();
        const bar = page.getByRole("region", { name: "Edit selected rows" });
        const shown = page.locator(".toasts .toast:visible");
        const priority = async (p: string) => {
          await bar.getByRole("button", { name: "Set priority" }).click();
          await page.getByRole("menu").getByText(p, { exact: true }).click();
        };
        const copy = () => copyTitle(page, other.id);
        // A pointer resting on a toast stops its time, so slow steps here can't use it up.
        const high = page.locator(".toasts .toast").filter({ hasText: "Priority set to high" });
        const rest = () => high.dispatchEvent("pointerover");
        const leave = () => high.dispatchEvent("pointerout");

        await priority("High");
        await expect(shown).toHaveText(/Priority set to high/);
        await rest();
        const barTop = (await box(bar)).y;
        await expect.poll(async () => (await box(shown)).y + (await box(shown)).height, { message: "the toast ends above the bar" }).toBeLessThanOrEqual(barTop);

        await copy(); // no Undo on this one
        await expect(shown).toHaveCount(1);
        await expect(shown).toHaveText(/Copied the title|Couldn't copy/);
        await shown.getByRole("button", { name: "Dismiss" }).tap();
        await expect(shown).toHaveText(/Priority set to high/);
        await expect(shown.getByRole("button", { name: "Undo" })).toBeVisible();

        // Left alone, the newer one runs out and the Undo still has its time.
        await copy();
        await expect(shown).toHaveText(/Copied the title|Couldn't copy/);
        await leave(); // covered now, which alone has to keep its time
        await page.clock.runFor(11_000);
        await expect(shown).toHaveText(/Priority set to high/);
        await rest();

        await priority("Low");
        await expect(shown).toHaveCount(1);
        await expect(shown).toHaveText(/Priority set to low/);
        await shown.getByRole("button", { name: "Undo" }).tap();
        await expect(shown).toHaveText(/Undone/);
        // Its four seconds only start once the page has its data again, which takes a while on a busy machine.
        await page.clock.runFor(3_000);
        await expect(shown).toHaveText(/Priority set to high/, { timeout: 10_000 });
      });
    }

    test("the dashboard's header buttons share one row", async ({ page }) => {
      await open(page, "./");
      // On a phone the quieter actions are named inside one "More" menu.
      const more = page.getByRole("button", { name: "More dashboard actions" });
      await more.click();
      const menu = page.getByRole("menu", { name: "Dashboard actions" });
      await expect(menu.getByRole("menuitem", { name: "Edit dashboard" })).toBeVisible();
      await expect(menu.getByRole("menuitem", { name: /in games$/ })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
      const buttons = [more, page.getByRole("button", { name: "Pick for tonight" })];
      for (const b of buttons) await expect(b).toBeVisible();
      const boxes = await Promise.all(buttons.map(box));
      const middles = boxes.map((b) => Math.round(b.y + b.height / 2));
      expect(new Set(middles).size, `middles ${middles.join(", ")}`).toBe(1);
      for (const b of boxes) expect(b.x + b.width).toBeLessThanOrEqual(size.width);
    });

    test("a tap does not leave a toast stuck open", async ({ page }) => {
      const g = await game(page, "E2E r28 Tap");
      await page.clock.install();
      await open(page, "./backlog");
      await copyTitle(page, g.id);
      const toast = page.locator(".toasts .toast:visible");
      await toast.locator("span").tap();
      await page.clock.runFor(12_000);
      await expect(page.locator(".toasts .toast")).toHaveCount(0);
    });
  });

test.describe("this week", () => {
  test.use({ viewport: DESKTOP });
  const day = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

  /** Answer the dashboard's two-week sessions request with made-up days, counted from the day it asks up to. */
  const sessions = (page: Page, make: (today: string, monday: string) => [string, number][]) =>
    page.route(
      (u) => u.pathname.endsWith("/api/sessions") && u.searchParams.has("from") && u.searchParams.has("to") && !u.searchParams.has("gameId"),
      (route) => {
        const today = new URL(route.request().url()).searchParams.get("to")!;
        const monday = day(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
        const rows = make(today, monday).map(([playedOn, minutes], i) => ({ id: i + 1, playedOn, minutes, note: null, source: "manual", playthroughId: 1, gameId: 1, title: "x" }));
        return route.fulfill({ json: rows });
      },
    );
  const week = (page: Page) => page.locator("section.dh .dh-week");

  test("says nothing is logged yet, and keeps last week's total", async ({ page }) => {
    await start(page, (await game(page, "E2E r28 Week")).id);
    await sessions(page, (_, monday) => [[day(monday, -6), 600], [day(monday, -5), 420]]);
    await open(page, "./");
    await expect(week(page).getByText("Nothing logged yet this week")).toBeVisible();
    await expect(week(page)).not.toContainText("than by this point");
    await expect(week(page).locator(".dh-facts div", { hasText: "Last week" }).locator("dd")).toHaveText("17h 00m");
  });

  test("compares with last week up to the same weekday", async ({ page }) => {
    await start(page, (await game(page, "E2E r28 Week")).id);
    await sessions(page, (today, monday) => {
      const rows: [string, number][] = [[today, 180], [day(today, -7), 60]];
      // Later in last week than today's weekday: in its total, not in the comparison. A Sunday has no later day.
      if (day(today, -6) < monday) rows.push([day(today, -6), 600]);
      return rows;
    });
    await open(page, "./");
    await expect(week(page).locator(".dh-delta")).toHaveText("2h 00m more than by this point last week");
  });
});

test.describe("desktop", () => {
  test.use({ viewport: DESKTOP });

  test("a timeline bar is easy to hit, and only its own row hits it", async ({ page }) => {
    const today = new Date().toISOString().slice(0, 10);
    for (const name of ["E2E r28 Bar One", "E2E r28 Bar Two"]) {
      const g = await game(page, name);
      await post(page, `api/games/${g.id}/complete`, { startedOn: new Date(Date.now() - 20 * 86_400_000).toISOString().slice(0, 10), completedOn: today });
    }
    await page.addInitScript(() => localStorage.setItem("gt.dashboard.layout", JSON.stringify({ v: 2, order: [], vis: { timeline: true }, size: {} })));
    await open(page, "./");
    const card = page.locator(".chart-card", { has: page.getByRole("heading", { name: "Play timeline" }) });
    await expect(card.locator(".tl-bar").nth(1)).toBeAttached();
    await card.scrollIntoViewIfNeeded();
    for (const i of [0, 1]) {
      const bar = card.locator(".tl-bar").nth(i);
      expect((await box(bar)).height).toBe(10); // drawn as before
      // Retried: a card that has only just scrolled into view is not hit-testable until it has painted.
      await expect(async () => {
        await bar.evaluate((el) => el.scrollIntoView({ block: "center", inline: "nearest" }));
        const m = await bar.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const row = el.closest(".tl-row")!.getBoundingClientRect();
          const x = r.left + Math.min(r.width / 2, 4);
          let mine = 0;
          let others = 0;
          for (let y = Math.ceil(row.top); y < row.bottom; y++) {
            const hit = document.elementFromPoint(x, y)?.closest(".tl-bar");
            if (hit === el) mine++;
            else if (hit) others++;
          }
          return { mine, others };
        });
        expect(m.mine).toBeGreaterThanOrEqual(23);
        expect(m.others).toBe(0);
      }).toPass({ timeout: 10_000 });
    }
  });

  test("a toast waits while the pointer or keyboard focus is on it", async ({ page }) => {
    const g = await game(page, "E2E r28 Hold");
    await page.clock.install();
    await open(page, "./backlog");
    const copy = async () => {
      await page.getByRole("searchbox", { name: "Search backlog titles" }).fill(g.title);
      await copyTitle(page, g.id);
    };
    const toast = page.locator(".toasts .toast");

    await copy();
    await toast.hover();
    await page.clock.runFor(30_000);
    await expect(toast).toBeVisible();
    await page.mouse.move(0, 0);
    await page.clock.runFor(12_000);
    await expect(toast).toHaveCount(0);

    await copy();
    await page.mouse.move(0, 0);
    await toast.getByRole("button", { name: "Dismiss" }).focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(toast.getByRole("button", { name: "Dismiss" })).toBeFocused();
    await page.clock.runFor(30_000);
    await expect(toast).toBeVisible();
    await page.getByRole("searchbox", { name: "Search backlog titles" }).focus();
    await page.clock.runFor(12_000);
    await expect(toast).toHaveCount(0);
  });

  test("toasts still stack on a wide screen", async ({ page }) => {
    const g = await game(page, "E2E r28 Stack");
    await open(page, "./backlog");
    await page.getByRole("searchbox", { name: "Search backlog titles" }).fill(g.title);
    for (let i = 0; i < 2; i++) {
      await copyTitle(page, g.id);
    }
    await expect(page.locator(".toasts .toast:visible")).toHaveCount(2);
  });
});

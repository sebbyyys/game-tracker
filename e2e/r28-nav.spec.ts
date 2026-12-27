/**
 * Phone navigation: the five-tab bottom bar, the six tabs inside a game, the Wishlist's grouping rows and "Copy titles".
 * Makes its own games through the API and deletes them afterwards. Needs AUTH_MODE=none, or E2E_PASSWORD.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { startSelecting } from "./backlog-helpers.ts";

const HEADERS = { "x-gt-client": "1" };
const STAMP = Date.now() % 100_000;
const PHONES = [{ width: 390, height: 844 }, { width: 360, height: 740 }];
const STYLES = ["classic", "midnight"] as const;
const TABS = ["Overview", "Edit", "Runs", "Play history", "Calendar", "Achievements"];

let made: number[] = [];
let count = 0;

async function open(page: Page, path: string, style: (typeof STYLES)[number] = "classic") {
  await page.addInitScript((s) => {
    localStorage.setItem("gt-style", s);
    localStorage.setItem("gt-theme", "dark");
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
/** A game being played, with an achievement, so the Achievements tab has a count to hide. */
async function playingGame(page: Page, name: string) {
  const g = await game(page, name);
  await post(page, `api/games/${g.id}/start`, { target: "Main" });
  await post(page, "api/achievements", { gameId: g.id, name: "First steps", rarityPct: 50 });
  return g;
}

test.beforeEach(async ({ page }) => signIn(page));
test.afterEach(async ({ page }) => {
  for (const id of made.splice(0)) await page.request.delete(`api/games/${id}`, { headers: HEADERS });
});

const box = async (l: Locator) => (await l.boundingBox())!;

type Point = { x: number; y: number };
/** A finger on the screen: down at `from`, moved in steps to `to`, held, then lifted. */
async function finger(page: Page, from: Point, to: Point = from, holdMs = 0) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
  if (to.x !== from.x || to.y !== from.y)
    for (let i = 1; i <= 8; i++)
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x + ((to.x - from.x) * i) / 8, y: from.y + ((to.y - from.y) * i) / 8 }] });
  if (holdMs) await page.waitForTimeout(holdMs);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}
const centre = async (l: Locator): Promise<Point> => {
  const b = await box(l);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

/** For each matched element: its box, its first icon's top, and the box of its visible label text. */
const measure = (items: Locator) =>
  items.evaluateAll((list) =>
    list.map((el) => {
      const range = document.createRange();
      const texts: Range[] = [];
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if (!n.textContent!.trim()) continue;
        range.selectNodeContents(n);
        if (range.getBoundingClientRect().width > 0) texts.push(range.cloneRange());
      }
      const r = el.getBoundingClientRect();
      const t = texts.map((x) => x.getBoundingClientRect());
      return {
        label: texts.map((x) => x.toString()).join(""),
        left: r.left, right: r.right, top: r.top, width: r.width, height: r.height,
        iconTop: el.querySelector("svg")?.getBoundingClientRect().top ?? null,
        textLeft: Math.min(...t.map((x) => x.left)), textRight: Math.max(...t.map((x) => x.right)), textTop: t[0]!.top,
      };
    }),
  );

/** The labels lie inside their own boxes and on screen, and none comes within 4px of the next. */
function expectClearLabels(items: Awaited<ReturnType<typeof measure>>, width: number) {
  items.forEach((m, i) => {
    expect(m.textLeft, `${m.label} starts inside its box`).toBeGreaterThanOrEqual(m.left);
    expect(m.textRight, `${m.label} ends inside its box`).toBeLessThanOrEqual(m.right);
    expect(m.left, m.label).toBeGreaterThanOrEqual(0);
    expect(m.right, m.label).toBeLessThanOrEqual(width);
    if (i) expect(m.textLeft - items[i - 1]!.textRight, `${items[i - 1]!.label} and ${m.label} don't touch`).toBeGreaterThanOrEqual(4);
  });
}

const drawerParts = (page: Page) => {
  const drawer = page.getByRole("dialog");
  const row = drawer.getByRole("tablist", { name: "Game details" });
  return {
    drawer,
    row,
    scroll: drawer.locator(".dw-scroll"),
    tab: (name: string) => row.getByRole("tab", { name: new RegExp(`^${name}`) }),
    close: drawer.getByRole("button", { name: "Close game details" }),
    grab: drawer.locator(".dw-grab"),
  };
};
/** The drawer is open and has finished sliding in. */
async function settled(page: Page) {
  const { row, grab } = drawerParts(page);
  await expect(row).toBeVisible();
  await expect.poll(async () => {
    const a = await box(grab);
    await page.waitForTimeout(100);
    return (await box(grab)).y - a.y;
  }).toBe(0);
}
/** On the Edit tab (the long one), scrolled until the tabs rest under the top strip. */
async function pin(page: Page) {
  const { drawer, row, scroll, tab, grab } = drawerParts(page);
  await tab("Edit").tap();
  await expect(drawer.locator(".ed-sec").first()).toBeVisible();
  await scroll.evaluate((e) => (e.scrollTop = 600));
  await expect.poll(async () => Math.abs((await box(row)).y - (await box(grab)).y - (await box(grab)).height)).toBeLessThan(1);
}

/** Every tab is wholly on screen, big enough, answers a touch anywhere on it, and is clear of the close button and drag handle. */
async function expectTabsWhole(page: Page, size: { width: number; height: number }) {
  const { row, close, grab } = drawerParts(page);
  const tabs = row.getByRole("tab");
  await expect(tabs).toHaveCount(TABS.length);
  const items = await measure(tabs);
  expectClearLabels(items, size.width);
  const covers = [await box(close), await box(grab)];
  for (const [i, m] of items.entries()) {
    expect(m.height, m.label).toBeGreaterThanOrEqual(44);
    expect(m.width, m.label).toBeGreaterThanOrEqual(40);
    expect(m.top + m.height, m.label).toBeLessThanOrEqual(size.height);
    for (const c of covers) expect(m.right <= c.x || m.left >= c.x + c.width || m.top >= c.y + c.height || m.top + m.height <= c.y, `${m.label} is clear of the top strip`).toBe(true);
    const missed = await tabs.nth(i).evaluate((el) => {
      const r = el.getBoundingClientRect();
      return [r.top + 1, r.top + r.height / 2, r.bottom - 1].flatMap((y) => [0.05, 0.5, 0.95].filter((f) => !el.contains(document.elementFromPoint(r.left + r.width * f, y))));
    });
    expect(missed, m.label).toEqual([]);
  }
}

/** The row is not a scroller in either direction. */
async function expectRowFixed(page: Page) {
  const m = await drawerParts(page).row.evaluate((e) => {
    e.scrollLeft = 200;
    e.scrollTop = 200;
    return { sw: e.scrollWidth, cw: e.clientWidth, sh: e.scrollHeight, ch: e.clientHeight, x: e.scrollLeft, y: e.scrollTop };
  });
  expect(m.sw).toBe(m.cw);
  expect(m.sh).toBe(m.ch);
  expect([m.x, m.y]).toEqual([0, 0]);
}

for (const size of PHONES)
  test.describe(`${size.width}px phone`, () => {
    test.use({ viewport: size, hasTouch: true });

    for (const style of STYLES) {
      test(`the bottom bar has five even tabs with Add in the middle (${style})`, async ({ page }) => {
        await open(page, "./", style); // Dashboard: the widest label is the bold one
        const bar = page.getByRole("navigation", { name: "Sections" });
        const items = await measure(bar.locator(".tb"));
        expect(items.map((m) => m.label)).toEqual(["Dashboard", "Playing", "Add", "Backlog", "More"]);
        expectClearLabels(items, size.width);
        const add = await box(bar.getByRole("button", { name: "Add" }));
        expect(Math.abs(add.x + add.width / 2 - size.width / 2)).toBeLessThanOrEqual(1);
        for (const m of items) {
          expect(m.height, m.label).toBeGreaterThanOrEqual(44);
          expect(m.width, m.label).toBeGreaterThanOrEqual(44);
          expect(Math.abs(m.iconTop! - items[0]!.iconTop!), `${m.label}: icons on one line`).toBeLessThan(0.5);
          expect(Math.abs(m.textTop - items[0]!.textTop), `${m.label}: labels on one line`).toBeLessThan(0.5);
        }
      });

      test(`Completed is the first entry under More, which shows as current there (${style})`, async ({ page }) => {
        await open(page, "./", style);
        const bar = page.getByRole("navigation", { name: "Sections" });
        const more = bar.getByRole("button", { name: "More", exact: true });
        await expect(bar.getByRole("link", { name: "Completed" })).toHaveCount(0);
        await expect(more).not.toHaveAttribute("aria-current", "page");
        await more.tap();
        const entries = page.getByRole("menu", { name: "More sections" }).getByRole("menuitem");
        await expect(entries.first()).toHaveText("Completed");
        await expect(entries.first().locator("svg")).toHaveCount(1);
        await entries.first().tap();
        await expect(page).toHaveURL(/\/completed/);
        await expect(page.getByRole("heading", { name: "Completed", level: 1 })).toBeVisible();
        await expect(more).toHaveAttribute("aria-current", "page");
        await expect(page.getByRole("menu")).toHaveCount(0);
      });

      test(`all six tabs of a game fit on screen and answer over their full height (${style})`, async ({ page }) => {
        const g = await playingGame(page, "E2E nav Tabs");
        await open(page, `./backlog?game=${g.id}`, style);
        await settled(page);
        const { drawer, row, tab } = drawerParts(page);

        await expect(tab("Play history")).toHaveText(/History/);
        expect((await measure(row.getByRole("tab"))).map((m) => m.label)).toEqual(["Overview", "Edit", "Runs", "History", "Calendar", "Achievements"]);
        await expectRowFixed(page);
        await expectTabsWhole(page, size);

        for (const pinned of [false, true]) {
          if (pinned) await pin(page);
          for (const name of TABS)
            for (const edge of ["top", "bottom"] as const) {
              // From another tab, so the tap is what selects this one. Edit is long enough to stay scrolled to where it was.
              if (pinned) await pin(page);
              else await tab(name === "Overview" ? "Runs" : "Overview").tap();
              if (pinned && name === "Edit") await tab("Overview").tap();
              const b = await box(tab(name));
              await page.touchscreen.tap(b.x + b.width / 2, edge === "top" ? b.y + 3 : b.y + b.height - 3);
              await expect(tab(name), `${name} from the ${edge}`).toHaveAttribute("aria-selected", "true");
              await expect(drawer).toBeVisible();
            }
          await pin(page);
          await expectRowFixed(page);
          await expectTabsWhole(page, size);
        }

        await tab("Achievements").tap();
        await page.keyboard.press("ArrowRight");
        await expect(tab("Overview")).toHaveAttribute("aria-selected", "true");
        await page.keyboard.press("ArrowLeft");
        await expect(tab("Achievements")).toBeFocused();
      });

      test(`a swipe that starts on the tabs scrolls the game, and the row stays put (${style})`, async ({ page }) => {
        const g = await playingGame(page, "E2E nav Swipe");
        await open(page, `./backlog?game=${g.id}`, style);
        await settled(page);
        const { drawer, row, scroll, tab, grab } = drawerParts(page);
        await tab("Edit").tap();
        await expect(drawer.locator(".ed-sec").first()).toBeVisible();
        const top = () => scroll.evaluate((e) => e.scrollTop);
        const lefts = async () => (await measure(row.getByRole("tab"))).map((m) => m.left);
        const before = await lefts();

        // Up, from a tab that is not the chosen one: the content moves, the choice does not.
        const from = await centre(tab("Calendar"));
        await finger(page, from, { x: from.x, y: from.y - 220 });
        await expect.poll(top).toBeGreaterThan(100);
        await expect(tab("Edit")).toHaveAttribute("aria-selected", "true");

        // Again from the pinned row, then back down.
        await pin(page);
        const pinned = await centre(tab("Runs"));
        const at = await top();
        await finger(page, pinned, { x: pinned.x, y: pinned.y - 200 });
        await expect.poll(top).toBeGreaterThan(at + 100);
        await page.waitForTimeout(600); // let the fling finish
        const further = await top();
        await finger(page, pinned, { x: pinned.x, y: pinned.y + 200 });
        await expect.poll(top).toBeLessThan(further - 100);
        await page.waitForTimeout(600);

        // Sideways does nothing.
        await finger(page, { x: size.width - 40, y: (await centre(tab("Calendar"))).y }, { x: 40, y: (await centre(tab("Calendar"))).y });
        await expect(tab("Edit")).toHaveAttribute("aria-selected", "true");
        expect(await lefts()).toEqual(before);
        await expectRowFixed(page);
        await expect(drawer).toBeVisible();
        expect((await box(row)).y).toBeGreaterThanOrEqual((await box(grab)).y + (await box(grab)).height - 1);
      });

      test(`dragging the handle down still closes the game, at the top and scrolled (${style})`, async ({ page }) => {
        const g = await playingGame(page, "E2E nav Handle");
        const { grab } = drawerParts(page);
        for (const scrolled of [false, true]) {
          await open(page, `./backlog?game=${g.id}`, style);
          await settled(page);
          if (scrolled) await pin(page);
          expect((await box(grab)).height).toBeGreaterThanOrEqual(44);
          // The sheet rests at half height on the way down: the first pull takes it there, the next one closes it.
          const pull = async () => {
            const from = await centre(grab);
            await finger(page, from, { x: from.x, y: from.y + 240 });
          };
          await pull();
          await expect(drawerParts(page).drawer).toHaveAttribute("data-detent", "half");
          await page.waitForTimeout(500);
          await pull();
          await expect(page).not.toHaveURL(/game=/);
        }
      });
    }

    test("the close button has a full touch target inside the top strip", async ({ page }) => {
      const g = await playingGame(page, "E2E nav Close");
      await open(page, `./backlog?game=${g.id}`);
      await settled(page);
      const { close, grab, drawer } = drawerParts(page);
      const strip = await box(grab);
      const missed = await close.evaluate(
        (el, [top, height]) => {
          const r = el.getBoundingClientRect();
          const x = r.left + r.width / 2;
          return [top! + 1, top! + height! / 2, top! + height! - 1].filter((y) => !el.contains(document.elementFromPoint(x, y)));
        },
        [strip.y, strip.height] as const,
      );
      expect(missed).toEqual([]);
      await close.tap();
      await expect(drawer).toHaveCount(0);
    });

    test("the loading placeholder's tab row has the height of the real one", async ({ page }) => {
      const g = await playingGame(page, "E2E nav Loading");
      let release = () => {};
      const held = new Promise<void>((r) => (release = r));
      await page.route((u) => u.pathname.endsWith(`/api/games/${g.id}`), async (route) => {
        await held;
        await route.continue();
      });
      await open(page, `./backlog?game=${g.id}`);
      const placeholder = page.locator(".drawer.dw .dw-tabs-sk");
      await expect.poll(async () => (await placeholder.boundingBox())?.height).toBeCloseTo(45, 1);
      release();
      const { row } = drawerParts(page);
      await expect(row).toBeVisible();
      expect((await box(row)).height).toBeCloseTo(45, 1); // boxes can be a hair off a whole pixel
    });

    test("the Wishlist's grouping rows line up with its title and search", async ({ page }) => {
      for (const [name, releaseYear] of [["E2E nav Old", 1999], ["E2E nav New", 2021]] as const) await game(page, name, { owned: false, releaseYear });
      await open(page, "./wishlist");
      const left = async (l: Locator) => (await box(l)).x;
      const title = await left(page.getByRole("heading", { name: "Wishlist", level: 1 }));
      expect(title).toBe(14);
      expect(await left(page.locator(".wl-add"))).toBe(title);
      for (const name of ["Group by", "Decade"]) expect(await left(page.locator(".wl-gb-l", { hasText: name })), name).toBe(title);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(size.width);
    });

    test.describe("copying", () => {
      test.use({ permissions: ["clipboard-read", "clipboard-write"] });

      test("Copy titles on a long-pressed selected row copies every selected title", async ({ page }) => {
        const games = [];
        for (const name of ["E2E nav Copy A", "E2E nav Copy B", "E2E nav Copy C"]) games.push(await game(page, name));
        await open(page, "./backlog");
        const rows = games.map((g) => page.locator(`li.cr[data-game-id="${g.id}"]`));
        await startSelecting(page); // the checkboxes come on request
        for (const r of rows) await r.getByRole("checkbox").check();

        // The middle of the screen, clear of the bars at either end; a long press is dropped if anything scrolls during it.
        await rows[0]!.evaluate((e) => e.scrollIntoView({ block: "center" }));
        await page.waitForTimeout(500);
        const t = await box(rows[0]!.getByText(games[0]!.title));
        const at = { x: t.x + 20, y: t.y + t.height / 2 };
        await finger(page, at, at, 700);
        const item = page.getByRole("menuitem", { name: "Copy titles" });
        await expect(item).toBeVisible();
        await page.waitForTimeout(800); // the click that ends a long press is ignored for this long
        await item.tap();

        await expect(page.locator(".toasts .toast:visible")).toContainText("Copied 3 titles.");
        const copied = (await page.evaluate(() => navigator.clipboard.readText())).split("\n");
        expect(copied.sort()).toEqual(games.map((g) => g.title).sort());
      });
    });
  });

/** Round 46: the Contrast setting and text contrast with it on High. Makes its own games and list and removes them. */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { lowContrast } from "./contrast-helpers.ts";
import { openSettings } from "./settings-helpers.ts";

test.use({ viewport: { width: 1280, height: 900 } });

const H = { "x-gt-client": "e2e" };
const STAMP = Date.now();
const LIST = `Zz e2e contrast list ${STAMP}`;
const title = (n: string) => `Zz e2e contrast ${n} ${STAMP}`;
const id: Record<string, number> = {};
let listId = 0;

async function post(request: APIRequestContext, path: string, data: object) {
  const res = await request.post(path, { headers: H, data });
  expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
  return res.json();
}

test.beforeAll(async ({ request }) => {
  for (const n of ["playing", "waiting", "finished"]) id[n] = (await post(request, "api/games", { title: title(n), genre: "Puzzle" })).result.id as number;
  await post(request, `api/games/${id.playing}/start`, { target: "Main" });
  const run = (await (await request.get(`api/games/${id.playing}`)).json()).playthroughs[0].id as number;
  await post(request, `api/playthroughs/${run}/sessions`, { duration: 95, playedOn: new Date().toISOString().slice(0, 10), note: "e2e" });
  await post(request, `api/games/${id.finished}/complete`, { startedOn: null, completedOn: "2004-03-01", score: 8 });
  listId = (await post(request, "api/lists", { name: LIST })).result.id as number;
  await post(request, `api/lists/${listId}/games`, { gameIds: [id.finished, id.waiting] });
});

test.afterAll(async ({ request }) => {
  if (listId) await request.delete(`api/lists/${listId}`, { headers: H });
  for (const n of Object.values(id)) await request.delete(`api/games/${n}`, { headers: H });
});

const html = (page: Page) => page.locator("html");
const choice = (page: Page, name: string) => page.getByRole("group", { name: "Contrast" }).getByRole("button", { name });

/** Notes what <html> says at the moment <body> appears: boot.js has run, the app has not. */
const noteFirstPaint = (page: Page) =>
  page.addInitScript(() => {
    new MutationObserver((_, watch) => {
      if (!document.body) return;
      (window as unknown as { first: string }).first = document.documentElement.dataset.contrast ?? "usual";
      watch.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });
const firstPaint = (page: Page) => page.evaluate(() => (window as unknown as { first: string }).first);

test("High applies at once and is there at first paint after a reload", async ({ page }) => {
  await noteFirstPaint(page);
  await openSettings(page, "appearance");
  await expect(choice(page, "Automatic")).toHaveAttribute("aria-pressed", "true");
  await expect(html(page)).not.toHaveAttribute("data-contrast");
  await choice(page, "High").click();
  await expect(html(page)).toHaveAttribute("data-contrast", "more");
  await page.reload();
  await expect(choice(page, "High")).toHaveAttribute("aria-pressed", "true");
  expect(await firstPaint(page)).toBe("more");
  // The keyboard ring is 3px.
  await choice(page, "Standard").focus();
  await page.keyboard.press("Tab");
  await expect(choice(page, "High")).toBeFocused();
  expect(await choice(page, "High").evaluate((e) => getComputedStyle(e).outlineWidth)).toBe("3px");
});

test("Automatic follows the device, and Standard overrides it", async ({ page }) => {
  await noteFirstPaint(page);
  await page.emulateMedia({ contrast: "more" });
  await openSettings(page, "appearance");
  expect(await firstPaint(page)).toBe("more");
  await expect(choice(page, "Automatic")).toHaveAttribute("aria-pressed", "true");
  await expect(html(page)).toHaveAttribute("data-contrast", "more");
  // A change on the device reaches the open page.
  await page.emulateMedia({ contrast: "no-preference" });
  await expect(html(page)).not.toHaveAttribute("data-contrast");
  await page.emulateMedia({ contrast: "more" });
  await expect(html(page)).toHaveAttribute("data-contrast", "more");
  await choice(page, "Standard").click();
  await expect(html(page)).not.toHaveAttribute("data-contrast");
  await page.reload();
  await expect(choice(page, "Standard")).toHaveAttribute("aria-pressed", "true");
  expect(await firstPaint(page)).toBe("usual");
  await choice(page, "Automatic").click();
  await expect(html(page)).toHaveAttribute("data-contrast", "more");
});

/** The pages the measurement visits, each with what to wait for and what part to read. */
const pages = (): [string, string, string?][] => [
  ["./", "main h1"],
  ["backlog", "main h1"],
  [`lists`, "main h1"],
  [`lists?list=${listId}`, "main h1"],
  [`backlog?game=${id.playing}`, "[role=dialog] h2", "[role=dialog]"],
  ["settings#appearance", "#appearance"],
  ["calendar", ".cal-cell"],
];

async function look(page: Page, style: string, theme: string) {
  await page.addInitScript(
    ([style, theme]) => {
      localStorage.setItem("gt-style", style!);
      localStorage.setItem("gt-theme", theme!);
      localStorage.setItem("gt-contrast", "high");
    },
    [style, theme] as const,
  );
}

async function visit(page: Page, path: string, ready: string) {
  await page.goto(path);
  await expect(page.locator(ready).first()).toBeVisible();
  // Let entrance fades finish before reading colours.
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
}

for (const style of ["classic", "midnight", "lamplight", "handheld"]) {
  for (const theme of ["dark", "light"]) {
    test(`High: text reads at 7:1 in ${style} ${theme}`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await look(page, style, theme);
      for (const [path, ready, within] of pages()) {
        await visit(page, path, ready);
        await expect(html(page)).toHaveAttribute("data-contrast", "more");
        expect.soft(await lowContrast(page, 7, within), path).toEqual([]);
      }
    });
  }
}

test("High keeps your own accent readable", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const theme of ["dark", "light"]) {
    await look(page, "midnight", theme);
    for (const accent of ["FFFF00", "14B8A6"]) {
      await visit(page, `settings?accent=${accent}#appearance`, "#appearance");
      expect.soft(await lowContrast(page, 7), `${accent} ${theme}`).toEqual([]);
    }
  }
});

test("High on a phone: readable and nothing sideways", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const style of ["classic", "lamplight"]) {
    await look(page, style, "light");
    for (const [path, ready, within] of pages()) {
      await visit(page, path, path === "calendar" ? "main h1" : ready);
      expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${style} ${path}`).toBe(0);
      expect.soft(await lowContrast(page, 7, within), `${style} ${path}`).toEqual([]);
    }
  }
});

test("calendar days keep their time and games inside, with the day panel beside them", async ({ page, request }) => {
  const run = (await (await request.get(`api/games/${id.playing}`)).json()).playthroughs[0].id as number;
  // Long times on two days of a month of its own.
  for (const [playedOn, duration] of [["2003-07-08", 1138], ["2003-07-09", 755]] as const) await post(request, `api/playthroughs/${run}/sessions`, { duration, playedOn, note: "e2e" });
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const width of [1280, 1100, 1600]) {
    await page.setViewportSize({ width, height: 900 });
    for (const style of ["classic", "midnight", "lamplight", "handheld"]) {
      await look(page, style, "light");
      await visit(page, "calendar?date=2003-07-08", ".cal-cell .cal-hrs");
      await expect(page.locator(".cal-cell .cal-hrs")).toHaveCount(2);
      const outside = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>(".cal-cell .cal-hrs, .cal-cell .cal-gchip, .cal-months .cal-chip span")].flatMap((e) => {
          const range = document.createRange();
          range.selectNodeContents(e);
          const [own, box] = [e.matches(".cal-gchip") ? e.getBoundingClientRect() : range.getBoundingClientRect(), e.closest(".cal-cell, .cal-chip")!.getBoundingClientRect()];
          return own.left < box.left - 0.5 || own.right > box.right + 0.5 || own.bottom > box.bottom + 0.5 ? [`${e.className || "month"} ${e.textContent}`] : [];
        }),
      );
      expect.soft(outside, `${style} at ${width}`).toEqual([]);
    }
  }
  // On a phone the day numbers stay in the middle of their day.
  await page.setViewportSize({ width: 390, height: 844 });
  await visit(page, "calendar?date=2003-07-08", ".cal-cell .cal-num");
  const off = await page.locator(".cal-cell").first().evaluate((c) => {
    const [cell, num] = [c.getBoundingClientRect(), c.querySelector(".cal-num")!.getBoundingClientRect()];
    return Math.abs(cell.left + cell.width / 2 - (num.left + num.width / 2));
  });
  expect(off).toBeLessThan(1);
});

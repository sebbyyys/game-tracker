/** Round 66: words that were too faint in some look, checked in every look, light and dark. Makes its own games and removes them. */
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { lowContrast } from "./contrast-helpers.ts";

test.use({ viewport: { width: 390, height: 844 } });

const H = { "x-gt-client": "e2e" };
const STAMP = Date.now();
const title = (n: string) => `Zz e2e faint ${n} ${STAMP}`;
const made: number[] = [];
const day = (back: number) => {
  const d = new Date();
  d.setDate(d.getDate() - back);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

async function post(request: APIRequestContext, path: string, data: object) {
  const res = await request.post(path, { headers: H, data });
  expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
  return res.json();
}

test.beforeAll(async ({ request }) => {
  const add = async (n: string, data: object) => {
    const id = (await post(request, "api/games", { title: title(n), ...data })).result.id as number;
    made.push(id);
    return id;
  };
  const playing = await add("playing", {});
  await add("waiting", { owned: true, priority: "High" });
  await add("wanted", { owned: false, priority: "Medium" });
  await post(request, `api/games/${await add("finished", {})}/complete`, { startedOn: null, completedOn: day(0), score: 9 });
  await post(request, `api/games/${playing}/start`, { target: "Main", startedOn: day(1) });
  const run = (await (await request.get(`api/games/${playing}`)).json()).playthroughs[0].id as number;
  // Yesterday is the longest day, so today's figure has a taller bar beside it; today still gets the darkest calendar step.
  await post(request, `api/playthroughs/${run}/sessions`, { duration: 1380, playedOn: day(1) });
  await post(request, `api/playthroughs/${run}/sessions`, { duration: 1040, playedOn: day(0) });
});

test.afterAll(async ({ request }) => {
  for (const id of made) await request.delete(`api/games/${id}`, { headers: H });
});

async function go(page: Page, path: string, shown: string) {
  await page.evaluate((u) => {
    history.pushState({}, "", u);
    dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
  }, path);
  await expect(page.locator(shown).filter({ visible: true }).first()).toBeVisible();
}

/** The named words, as they are once nothing is moving. */
async function faint(page: Page, words: string, min = 4.5) {
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
  return lowContrast(page, min, words);
}

/** Chart figures that lie on a bar. */
const onABar = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".chart text.vl")].flatMap((t) => {
      const a = t.getBoundingClientRect();
      const hit = [...t.closest("svg")!.querySelectorAll("path.bar")].some((bar) => {
        const b = bar.getBoundingClientRect();
        return Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 3;
      });
      return hit ? [t.textContent] : [];
    }),
  );

for (const look of ["classic", "midnight", "lamplight", "handheld"]) {
  for (const theme of ["dark", "light"]) {
    test(`${look}, ${theme}: scores, calendar days, settings subtitle and priority words can be read`, async ({ page }) => {
      await page.addInitScript(([look, theme]) => {
        localStorage.setItem("gt-style", look!);
        localStorage.setItem("gt-theme", theme!);
      }, [look, theme]);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto("./");
      await expect(page.locator("main h1").first()).toBeAttached();
      if (look === "classic" || look === "midnight") {
        await expect(page.locator(".dl-score").first()).toBeVisible();
        await expect(page.locator(".chart text.vl").first()).toBeVisible();
      }
      expect.soft(await faint(page, ".dl-score, .dh-goal-head b"), "dashboard").toEqual([]);
      await expect.soft.poll(() => onABar(page), { message: "chart figures on bars", timeout: 2000 }).toEqual([]);

      await go(page, "/calendar", ".cal-cell.today");
      expect.soft(await faint(page, ".cal-cell.today .cal-num"), "today's number").toEqual([]);
      // December 2026 starts on a Tuesday and ends on a Thursday, so it shows other months' days.
      await go(page, "/calendar?date=2026-12-01", ".cal-cell.out");
      expect.soft(await faint(page, ".cal-cell.out .cal-num, .cal-cell.out .cal-hrs"), "other months' days").toEqual([]);

      await go(page, "/wishlist", `text=${title("wanted")}`);
      expect.soft(await faint(page, ".bc-t, .wl-facts"), "wishlist").toEqual([]);

      // Handheld's phone rows leave the priority out.
      await go(page, "/backlog", look === "handheld" ? `text=${title("waiting")}` : ".prio");
      expect.soft(await faint(page, ".prio"), "priority words").toEqual([]);
      await page.evaluate(() => (document.documentElement.dataset.contrast = "more"));
      expect.soft(await faint(page, ".prio", 7), "priority words, high contrast").toEqual([]);
      await page.evaluate(() => delete document.documentElement.dataset.contrast);

      // The subtitle of the chosen settings topic is only there beside the page, on a wide screen.
      await page.setViewportSize({ width: 1280, height: 900 });
      await go(page, "/settings", '.st-nav a[aria-current="true"] small');
      expect.soft(await faint(page, '.st-nav a[aria-current="true"] small'), "settings subtitle").toEqual([]);
    });
  }
}

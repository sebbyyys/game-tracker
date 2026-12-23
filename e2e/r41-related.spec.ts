/**
 * Round 41b: "Related games" on Overview, and the critics' score. Series are matched from titles for real; developers and
 * scores only come from outside lookups, which are off on a test instance, so they are put into the server's answers in
 * the browser. Makes its own games and removes them. SHOTS=<folder> saves pictures of the panel.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block", viewport: { width: 1280, height: 900 } });

const H = { "x-gt-client": "e2e" };
const LOOKS = ["classic", "midnight", "lamplight", "handheld"] as const;
let made: number[] = [];

test.beforeEach(async ({ page }) => {
  await page.goto("./");
  await page.evaluate(() => localStorage.setItem("gt-style", "classic"));
});

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  for (const id of made.splice(0)) await page.request.delete(`api/games/${id}`, { headers: H });
});

async function post(page: Page, path: string, data: object) {
  const res = await page.request.post(path, { headers: H, data });
  expect(res.ok(), `${path}: ${await res.text()}`).toBe(true);
  return res.json();
}

async function add(page: Page, title: string, data: object = {}): Promise<number> {
  const id = (await post(page, "api/games", { title, ...data })).result.id as number;
  made.push(id);
  return id;
}

const panel = (page: Page) => page.getByRole("dialog");
const related = (page: Page) => panel(page).getByRole("region", { name: "Related games" });
const rows = (within: Locator) => within.locator(".kin-row");
const title = (page: Page, name: string) => panel(page).getByRole("heading", { level: 2, name, exact: true });

async function open(page: Page, id: number, name: string) {
  await page.goto(`backlog?game=${id}`);
  await expect(title(page, name)).toBeVisible();
  await expect(panel(page).getByRole("heading", { name: "Links" })).toBeVisible();
}

/** Put fields into one game's answer, as a finished lookup would have. */
async function lookedUp(page: Page, id: number, facts: object) {
  await page.route(new RegExp(`/api/games/${id}$`), async (route) => {
    const real = await route.fetch();
    const body = await real.json();
    await route.fulfill({ response: real, json: { ...body, game: { ...body.game, ...facts } } });
  });
}

async function shot(page: Page, name: string) {
  if (process.env.SHOTS) await panel(page).screenshot({ path: `${process.env.SHOTS}/${name}.png`, animations: "disabled" });
}

/** "Zz e2e Lantern" and four more of its series, one of each status. */
async function lanterns(page: Page) {
  const me = await add(page, "Zz e2e Lantern", { releaseYear: 2017 });
  const owned = await add(page, "Zz e2e Lantern 2", { releaseYear: 2019 });
  await add(page, "Zz e2e Lantern 3", { owned: false, releaseYear: 2023 });
  const playing = await add(page, "Zz e2e Lantern 4");
  await post(page, `api/games/${playing}/start`, { target: "Main" });
  const done = await add(page, "Zz e2e Lantern: First Light");
  await post(page, `api/games/${done}/complete`, { score: 8 });
  return { me, owned };
}

test("lists the series with statuses in words, opens one in the same panel, and Back returns", async ({ page }) => {
  const { me, owned } = await lanterns(page);
  await open(page, me, "Zz e2e Lantern");
  const section = related(page);
  await expect(section.getByRole("heading", { name: "Same series" })).toBeVisible();
  await expect(section.getByRole("heading", { name: /^More from/ })).toHaveCount(0);
  await expect(rows(section)).toHaveText([/Lantern 2\s*Backlog/, /Lantern 3\s*Wishlist/, /Lantern 4\s*Now playing/, /First Light\s*Completed/]);
  // Just before the links.
  await expect(panel(page).locator('section.kin + section[aria-labelledby="dw-links"]')).toHaveCount(1);

  await section.getByRole("button", { name: /Lantern 2/ }).click();
  await expect(title(page, "Zz e2e Lantern 2")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`game=${owned}(&|$)`));
  await expect(rows(related(page)).first()).toContainText("Zz e2e Lantern");
  await expect(panel(page)).toBeFocused();

  await page.goBack();
  await expect(title(page, "Zz e2e Lantern")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`game=${me}(&|$)`));
  await expect(rows(related(page))).toHaveCount(4);
});

test("shows the developer's other games, and all of a long series on request", async ({ page }) => {
  const me = await add(page, "Zz e2e Harbour");
  for (let i = 2; i <= 9; i++) await add(page, `Zz e2e Harbour ${i}`, { releaseYear: 2000 + i });
  const orchard = await add(page, "Zz e2e Orchard");
  await page.route(new RegExp(`/api/games/${me}/related`), async (route) => {
    const real = await route.fetch();
    const body = await real.json();
    const game = { ...body.series.games[0], id: orchard, title: "Zz e2e Orchard", owned: false };
    await route.fulfill({ response: real, json: { ...body, developer: { name: "Zz Studio", total: 1, games: [game] } } });
  });
  await open(page, me, "Zz e2e Harbour");
  const section = related(page);
  await expect(section.getByRole("heading", { name: "More from Zz Studio" })).toBeVisible();
  const series = section.getByRole("list", { name: "Same series" });
  await expect(rows(series)).toHaveCount(6);
  await expect(section.getByRole("list", { name: "More from Zz Studio" }).locator(".kin-row")).toHaveText([/Zz e2e Orchard\s*Wishlist/]);
  const longer = page.waitForRequest((r) => r.url().includes(`/api/games/${me}/related`) && r.url().includes("limit="));
  await section.getByRole("button", { name: "Show all 8" }).click();
  await longer;
  await expect(rows(series)).toHaveCount(8);
  await expect(section.getByRole("button", { name: /^Show all/ })).toHaveCount(0);
  await shot(page, "classic-desktop-long");
});

test("shows nothing while loading, or when there is nothing related", async ({ page }) => {
  const alone = await add(page, "Zz e2e Solitary Pinwheel");
  const answered = page.waitForResponse((r) => r.url().includes(`/api/games/${alone}/related`));
  await open(page, alone, "Zz e2e Solitary Pinwheel");
  await answered;
  await expect(panel(page).getByText("Related games")).toHaveCount(0);

  const { me } = await lanterns(page);
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route(new RegExp(`/api/games/${me}/related`), async (route) => {
    await held;
    await route.continue();
  });
  await open(page, me, "Zz e2e Lantern");
  await expect(panel(page).getByText("Related games")).toHaveCount(0);
  release();
  await expect(related(page)).toBeVisible();
});

test("the critics' score sits under your score, or else under Details", async ({ page }) => {
  const backlog = await add(page, "Zz e2e Critic Backlog");
  const scored = await add(page, "Zz e2e Critic Scored");
  await post(page, `api/games/${scored}/complete`, { score: 8 });
  const unscored = await add(page, "Zz e2e Critic Unscored");
  await post(page, `api/games/${unscored}/complete`, {});
  await lookedUp(page, backlog, { criticScore: 93, criticSource: "metacritic" });
  await lookedUp(page, scored, { criticScore: 81, criticSource: "igdb" });
  await lookedUp(page, unscored, { criticScore: 77, criticSource: "igdb" });
  const fact = () => panel(page).locator(".dw-fact").filter({ hasText: "Critic score" });
  const score = () => panel(page).locator(".dw-key").filter({ has: page.getByText("Score", { exact: true }) });

  await open(page, backlog, "Zz e2e Critic Backlog");
  await expect(fact()).toContainText("93/100");
  await expect(fact()).toContainText("Metacritic");
  await shot(page, "classic-desktop-backlog-critic");

  await open(page, scored, "Zz e2e Critic Scored");
  await expect(score()).toContainText("Critics 81/100, IGDB");
  await expect(fact()).toHaveCount(0);
  await shot(page, "classic-desktop-completed-critic");

  await open(page, unscored, "Zz e2e Critic Unscored");
  await expect(fact()).toContainText("77/100");
  await expect(fact()).toContainText("IGDB");
  await expect(score()).not.toContainText("Critics");

  // None known: nothing shows.
  const none = await add(page, "Zz e2e Critic None");
  await open(page, none, "Zz e2e Critic None");
  await expect(panel(page).getByText(/Critic/).filter({ hasNotText: "Zz e2e" })).toHaveCount(0);
});

test("on a phone nothing scrolls sideways and every row is a full tap target", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const me = await add(page, "Zz e2e Meadow");
  for (let i = 2; i <= 9; i++) await add(page, `Zz e2e Meadow ${i}: The Extraordinarily Long Subtitle of a Very Long Game Indeed`);
  await post(page, `api/games/${me}/complete`, { score: 7 });
  await lookedUp(page, me, { criticScore: 88, criticSource: "metacritic" });
  await open(page, me, "Zz e2e Meadow");
  const section = related(page);
  await expect(rows(section)).toHaveCount(6);
  await section.scrollIntoViewIfNeeded();
  for (const row of await rows(section).all()) expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // Small buttons are drawn lower on a phone, with a hit area that reaches past them: a press 3px outside still lands.
  const more = section.getByRole("button", { name: "Show all 8" });
  await more.evaluate((e) => e.scrollIntoView({ block: "center" }));
  expect(
    await more.evaluate((e) => {
      const r = e.getBoundingClientRect();
      return [r.height >= 36, ...[r.top - 3, r.bottom + 3].map((y) => document.elementFromPoint(r.x + r.width / 2, y) === e)];
    }),
  ).toEqual([true, true, true]);
  const sideways = () => page.evaluate(() => [document.querySelector(".drawer .dw-scroll")!, document.documentElement].map((e) => e.scrollWidth - e.clientWidth));
  expect(await sideways()).toEqual([0, 0]);
  await section.getByRole("button", { name: "Show all 8" }).scrollIntoViewIfNeeded();
  await shot(page, "classic-phone-related");
  await panel(page).locator(".dw-scroll").evaluate((e) => e.scrollTo({ top: 0 }));
  await expect(panel(page).getByText("Critics 88/100, Metacritic")).toBeVisible();
  await shot(page, "classic-phone-critic");
});

test("reads well in all four looks, light and dark", async ({ page }) => {
  const { me } = await lanterns(page);
  await lookedUp(page, me, { criticScore: 93, criticSource: "metacritic" });
  for (const look of LOOKS)
    for (const theme of ["dark", "light"]) {
      await page.evaluate(([l, t]) => (localStorage.setItem("gt-style", l!), localStorage.setItem("gt-theme", t!)), [look, theme]);
      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        await open(page, me, "Zz e2e Lantern");
        await expect(page.locator("html")).toHaveAttribute("data-style", look);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        const section = related(page);
        await expect(rows(section)).toHaveCount(4);
        // Every word of every row is inside its row and beside the cover, never under it.
        const spills = await rows(section).evaluateAll(
          (list) =>
            list.filter((e) => {
              const cover = e.querySelector(".gart")!.getBoundingClientRect();
              return e.scrollWidth > e.clientWidth || [...e.querySelectorAll(".kin-t, .kin-s")].some((t) => t.getBoundingClientRect().left < cover.right || t.getBoundingClientRect().right > e.getBoundingClientRect().right + 1);
            }).length,
        );
        expect(spills, `${look} ${theme} ${width}`).toBe(0);
        expect(await panel(page).locator(".dw-scroll").evaluate((e) => e.scrollWidth - e.clientWidth), `${look} ${theme} ${width}`).toBe(0);
        await section.getByRole("button").last().scrollIntoViewIfNeeded();
        await shot(page, `${look}-${theme}-${width === 390 ? "phone" : "desktop"}`);
      }
    }
});

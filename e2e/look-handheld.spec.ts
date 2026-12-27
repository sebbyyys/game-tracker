/** The Handheld look: its own views (screens, shelf, cartridge wall), keyboard, no sideways scroll and words over art. */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { openView } from "./backlog-helpers.ts";
import { SETTINGS_PATHS } from "./settings-helpers.ts";
import { setProgress } from "./progress-helpers.ts";

test.use({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });

const HEADERS = { "x-gt-client": "1" };
const STAMP = Date.now() % 100_000;
const LONG = "and the Very Long Subtitle That Goes On Well Past Any Sensible Width Definitive Edition";
let made: number[] = [];
let pinnedBefore: number | null = null;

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
const add = async (page: Page, name: string) => {
  const title = `AAA ${name} ${STAMP}`;
  const id = (await post(page, "api/games", { title })).id as number;
  made.push(id);
  return { id, title };
};
/** A game on the go, pinned so it takes the big screen, with time logged today. */
async function onTheGo(page: Page, name: string) {
  const game = await add(page, name);
  const pt = (await post(page, `api/games/${game.id}/start`, { target: "Main" })).playthrough.id as number;
  await post(page, `api/playthroughs/${pt}/sessions`, { duration: 30 });
  await page.request.put("api/settings", { headers: HEADERS, data: { playing: { pinnedGameId: game.id } } });
  return game;
}

const open = async (page: Page, path: string) => {
  const [at, hash] = path.split("#");
  await page.goto(`${at}?style=handheld${hash ? `#${hash}` : ""}`);
  await expect(page.locator("html")).toHaveAttribute("data-style", "handheld");
};

test.beforeEach(async ({ page }) => {
  await signIn(page);
  pinnedBefore = (await (await page.request.get("api/settings")).json()).playing.pinnedGameId;
});
test.afterEach(async ({ page }) => {
  for (const id of made.splice(0)) await page.request.delete(`api/games/${id}`, { headers: HEADERS });
  await page.request.put("api/settings", { headers: HEADERS, data: { playing: { pinnedGameId: pinnedBefore } } });
});

test("dashboard: the game is on the screen with one Log time button and no quick adds", async ({ page }) => {
  const game = await onTheGo(page, "Screen");
  await open(page, "./");
  await expect(page.locator(".hh-now h2")).toContainText(game.title);
  await expect(page.locator(".hh-deck").getByRole("button", { name: "Log time" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: /^\+\s*\d+\s*(m|h)$/ })).toHaveCount(0);
});

test("now playing: screens by default, a long title whole, its menu and Log time, and another layout is remembered", async ({ page }) => {
  const game = await onTheGo(page, `Play ${LONG}`);
  await open(page, "playing");
  const card = page.locator(`.hh-play[data-game-id="${game.id}"]`);
  await expect(card.locator("h2")).toHaveText(game.title);
  await expect(card).toContainText("1 day played in the last four weeks");
  await card.getByRole("button", { name: `More actions for ${game.title}` }).press("Enter");
  await expect(page.getByRole("menuitem", { name: "Start timer" })).toBeVisible();
  await page.keyboard.press("Escape");
  await card.getByRole("button", { name: "Log time" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");

  const layout = async (name: string) => {
    await page.getByRole("button", { name: "View", exact: true }).click();
    await page.getByRole("menuitemradio", { name, exact: true }).click();
  };
  await layout("List");
  await expect(page.locator("section.hero")).toBeVisible();
  await expect(page.locator(".hh-play")).toHaveCount(0);
  await page.reload();
  await expect(page.locator("section.hero")).toBeVisible();
  await layout("Screens");
  await expect(card).toBeVisible();
});

test("backlog: a shelf you can walk with the arrows, and the table is one click away", async ({ page }) => {
  const one = await add(page, "Spine one");
  await add(page, "Spine two");
  await open(page, "backlog");
  const spines = page.locator(".hh-spine");
  await expect(spines.first()).toHaveAccessibleName(/1 of \d+\.$/);
  // No length yet: striped. And every spine is painted, on the screen or far below it.
  await expect(page.locator(`.hh-spine[data-game-id="${one.id}"]`)).toHaveClass(/\bnone\b/);
  expect(await spines.evaluateAll((els) => els.filter((e) => !e.querySelector(".hh-spine-title > span")!.checkVisibility({ contentVisibilityAuto: true })).length)).toBe(0);
  await spines.first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(spines.nth(1)).toBeFocused();
  await page.keyboard.press("End");
  await expect(spines.last()).toBeFocused();
  await page.keyboard.press("Home");
  await expect(spines.first()).toBeFocused();

  // On the Backlog the view switch is in the View menu.
  const views = page.getByRole("dialog", { name: "View options" }).getByRole("group", { name: "View" });
  await openView(page);
  await views.getByRole("button", { name: "Table view" }).click();
  await expect(page.locator("table tbody tr").first()).toBeVisible();
  await page.reload();
  await expect(page.locator("table tbody tr").first()).toBeVisible();
  await expect(spines).toHaveCount(0);
  await openView(page);
  await views.getByRole("button", { name: "Shelf view" }).click();
  await expect(spines.first()).toBeVisible();
});

test("completed: cartridges by default, keyboard, and another view is remembered", async ({ page }) => {
  for (const name of ["Done one", "Done two"]) {
    const g = await add(page, name);
    await post(page, `api/games/${g.id}/complete`, { score: 9 });
  }
  await open(page, "completed");
  const carts = page.locator(".hh-done");
  await expect(carts.first()).toBeVisible();
  await carts.first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(carts.nth(1)).toBeFocused();
  await expect(carts.nth(1)).toHaveAccessibleName(/finished/);

  const views = page.getByRole("group", { name: "View" });
  await views.getByRole("button", { name: "Table view" }).click();
  await expect(page.locator("table tbody tr").first()).toBeVisible();
  await page.reload();
  await expect(page.locator("table tbody tr").first()).toBeVisible();
  await views.getByRole("button", { name: "Cartridges view" }).click();
  await expect(carts.first()).toBeVisible();
});

for (const width of [1440, 390, 360]) {
  test(`no sideways scroll at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await onTheGo(page, `Wide ${LONG}`);
    await add(page, `Shelved ${LONG}`);
    const done = await add(page, `Finished ${LONG}`);
    await post(page, `api/games/${done.id}/complete`, { score: 8 });
    for (const [path, ready] of [["./", ".hh-now h2"], ["playing", ".hh-play"], ["backlog", ".hh-spine"], ["completed", ".hh-done"], ["wishlist", "h1"], ["calendar", ".cal-cell"], ["achievements", "h1"], ...SETTINGS_PATHS.map((p) => [p, p.includes("#") ? ".st-topic:not([hidden])" : "h1"] as const)] as const) {
      await open(page, path);
      await expect(page.locator(ready).first()).toBeVisible();
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), { message: path }).toBeLessThanOrEqual(0);
    }
  });
}

/** WCAG contrast between the words' colour and the brightest of what is behind them. */
async function contrastBehind(page: Page, screen: Locator, words: Locator): Promise<number> {
  const colour = await words.evaluate((el) => getComputedStyle(el).color);
  const box = (await words.boundingBox())!;
  const hide = await page.addStyleTag({ content: ".hh-screen * { color: transparent !important; text-shadow: none !important; transition: none !important }" });
  await expect(screen).toBeVisible();
  const shot = (await page.screenshot({ clip: box, animations: "disabled" })).toString("base64");
  await hide.evaluate((s) => (s as HTMLStyleElement).remove());
  return page.evaluate(
    async ({ shot, colour }) => {
      const lum = (r: number, g: number, b: number) => [r, g, b].map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i]!, 0);
      const img = new Image();
      img.src = `data:image/png;base64,${shot}`;
      await img.decode();
      const c = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
      const x = c.getContext("2d")!;
      x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data;
      const all: number[] = [];
      for (let i = 0; i < d.length; i += 4) all.push(lum(d[i]!, d[i + 1]!, d[i + 2]!));
      all.sort((a, b) => a - b);
      const [r, g, b] = colour.match(/[\d.]+/g)!.map(Number);
      return (lum(r!, g!, b!) + 0.05) / (all[Math.floor(all.length * 0.98)]! + 0.05);
    },
    { shot, colour },
  );
}

for (const width of [1440, 390]) {
  test(`words on a screen stay readable over a white cover at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    // A new instance shows the Get started card above the screen, which puts the words under the phone's bar.
    await page.route("**/api/setup", (r) => r.fulfill({ json: { setup: null } }));
    const game = await onTheGo(page, "White cover");
    // The pace line is only there with progress on.
    await setProgress(page, true);
    await page.setContent('<body style="margin:0;background:#fff"></body>');
    const white = await page.screenshot({ clip: { x: 0, y: 0, width: Math.min(width, 960), height: 310 } });
    const art = await page.request.post(`api/games/${game.id}/art/custom`, { headers: HEADERS, multipart: { file: { name: "white.png", mimeType: "image/png", buffer: white } } });
    expect(art.ok(), `art: ${art.status()}`).toBeTruthy();
    for (const [path, screen, words] of [["./", ".hh-now", [".hh-now h2 button", ".hh-now .hh-sub", ".hh-now .hh-readouts dt", ".hh-now .hh-pace"]], ["playing", `.hh-play[data-game-id="${game.id}"] .hh-screen`, ["h2 button", ".hh-sub", ".hh-play-big b", ".hh-pace"]]] as const) {
      await open(page, path);
      const s = page.locator(screen);
      await expect(s).toBeVisible();
      await expect.poll(() => s.locator("img").first().evaluate((i) => (i as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      for (const w of words) {
        const el = path === "playing" ? s.locator(w) : page.locator(w);
        await el.scrollIntoViewIfNeeded();
        expect(await contrastBehind(page, s, el), `${path} ${w}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
}

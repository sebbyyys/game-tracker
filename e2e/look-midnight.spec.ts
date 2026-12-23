/**
 * Midnight's dashboard: the hero with the game's art and glow, the switcher, one Log time button, saved layouts.
 * Makes its own games through the API and deletes them afterwards. Needs AUTH_MODE=none, or E2E_PASSWORD.
 */
import { expect, test, type Page } from "@playwright/test";
import { setProgress } from "./progress-helpers.ts";

const HEADERS = { "x-gt-client": "1" };
const STAMP = Date.now() % 100_000;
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
const pin = (page: Page, id: number | null) => page.request.put("api/settings", { headers: HEADERS, data: { playing: { pinnedGameId: id } } });

/** A game on the go with time logged today, so it is among the five in the switcher. */
async function onTheGo(page: Page, name: string) {
  const title = `AAA ${name} ${STAMP}`;
  const id = (await post(page, "api/games", { title, hltbMainMin: 600 })).id as number;
  made.push(id);
  const pt = (await post(page, `api/games/${id}/start`, { target: "Main" })).playthrough.id as number;
  await post(page, `api/playthroughs/${pt}/sessions`, { duration: 30 });
  return { id, title };
}

/** A cover drawn in the browser: one flat colour, the worst case for text laid over it. */
async function cover(page: Page, id: number, colour: string) {
  const b64 = await page.evaluate((c) => {
    const el = document.createElement("canvas");
    el.width = 920;
    el.height = 430;
    const ctx = el.getContext("2d")!;
    ctx.fillStyle = c;
    ctx.fillRect(0, 0, el.width, el.height);
    return el.toDataURL("image/jpeg", 0.92).split(",")[1]!;
  }, colour);
  const res = await page.request.post(`api/games/${id}/art/custom`, { headers: { ...HEADERS, "content-type": "image/jpeg" }, data: Buffer.from(b64, "base64") });
  expect(res.ok(), `art: ${res.status()}`).toBeTruthy();
}

async function openMidnight(page: Page, theme = "dark", layout: object | null = null) {
  await page.addInitScript(([t, l]) => {
    localStorage.setItem("gt-style", "midnight");
    localStorage.setItem("gt-theme", t!);
    if (l) localStorage.setItem("gt.dashboard.layout.midnight", l);
    else localStorage.removeItem("gt.dashboard.layout.midnight");
  }, [theme, layout ? JSON.stringify(layout) : null] as const);
  await page.goto("./");
  await expect(page.locator("html")).toHaveAttribute("data-style", "midnight");
}

const hero = (page: Page) => page.getByRole("region", { name: "This week and the game on the go" });
const switcher = (page: Page) => page.getByRole("group", { name: "Choose the game on the dashboard" });
const leftOff = (page: Page) => page.getByRole("region", { name: "Where you left off" });
const heroTitle = (page: Page) => hero(page).getByRole("heading", { level: 2 });

test.beforeEach(async ({ page }) => {
  await signIn(page);
  pinnedBefore = (await (await page.request.get("api/settings")).json()).playing.pinnedGameId;
});
test.afterEach(async ({ page }) => {
  for (const id of made.splice(0)) await page.request.delete(`api/games/${id}`, { headers: HEADERS });
  await pin(page, pinnedBefore);
});

test("the hero has one Log time button, and the timer is on the game's menu", async ({ page }) => {
  const g = await onTheGo(page, "Hero");
  await pin(page, g.id);
  await setProgress(page, true);
  await openMidnight(page);
  await expect(heroTitle(page)).toHaveText(g.title);
  await expect(leftOff(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Log time" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: /^\+(15m|30m|1h)$/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Start timer" })).toHaveCount(0);
  await expect(hero(page).getByRole("progressbar", { name: `Progress on ${g.title}` })).toHaveAttribute("aria-valuenow", "5");

  await hero(page).getByRole("button", { name: `More for ${g.title}` }).press("Enter");
  await expect(page.getByRole("menuitem", { name: "Start timer" })).toBeVisible();
  await page.keyboard.press("Escape");

  await hero(page).getByRole("button", { name: "Log time" }).click();
  await expect(page.getByRole("dialog", { name: "Log time" })).toBeVisible();
});

test("click or 1 to 5 switches the game; the switcher survives hiding the hero", async ({ page }) => {
  const a = await onTheGo(page, "Switch A");
  const b = await onTheGo(page, "Switch B");
  await pin(page, a.id);
  await openMidnight(page);
  await expect(switcher(page)).toHaveCount(1);
  const buttons = switcher(page).getByRole("button");
  await expect(buttons.first()).toBeVisible();
  const numberOf = async (title: string) => (await switcher(page).getByRole("button", { name: title }).getAttribute("aria-keyshortcuts"))!;

  await page.keyboard.press(await numberOf(b.title));
  await expect(heroTitle(page)).toHaveText(b.title);
  await expect(leftOff(page).getByRole("button", { name: b.title })).toBeVisible();
  await switcher(page).getByRole("button", { name: a.title }).click();
  await expect(heroTitle(page)).toHaveText(a.title);

  // Typing a number in a field is just typing.
  await leftOff(page).getByLabel("Area").click();
  await page.keyboard.press(await numberOf(b.title));
  await expect(heroTitle(page)).toHaveText(a.title);
  await page.keyboard.press("Escape");

  // Without the hero the plain switcher takes over, and "Where you left off" offers Log time itself.
  await page.getByRole("button", { name: "Edit dashboard" }).click();
  await page.getByRole("button", { name: "Hide Now and this week" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(switcher(page)).toHaveCount(1);
  await expect(leftOff(page).getByRole("button", { name: "Log time" })).toBeVisible();
});

test("a saved layout keeps its order and hidden panels; the new panel appears and can be hidden", async ({ page }) => {
  await openMidnight(page, "dark", { order: ["goal", "hero", "suggestions", "kpis"], vis: { rhythm: false, kpis: true, goal: true }, size: {} });
  const goal = page.locator(".goal-panel");
  await expect(goal).toBeVisible();
  expect((await goal.boundingBox())!.y).toBeLessThan((await hero(page).boundingBox())!.y);
  await expect(page.locator("section.rh")).toHaveCount(0);
  await expect(leftOff(page)).toBeVisible();
  await page.getByRole("button", { name: "Edit dashboard" }).click();
  await page.getByRole("button", { name: "Hide Where you left off" }).click();
  await expect(leftOff(page)).toHaveCount(0);
});

for (const width of [1440, 390, 360]) {
  test(`no sideways scroll with a very long title at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    const title = "Supercalifragilisticexpialidocious Adventures of the Extraordinarily Longwinded Kingdom: Definitive Anniversary Edition";
    const g = await onTheGo(page, title);
    await onTheGo(page, "Short");
    await pin(page, g.id);
    await openMidnight(page);
    await expect(heroTitle(page)).toHaveText(g.title);
    await expect(switcher(page).getByRole("button", { name: g.title })).toHaveAttribute("title", g.title);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
}

/** The lowest contrast between each run of hero text and the lightest pixel behind it. */
async function worstContrast(page: Page) {
  const card = page.locator(".mh-card");
  await expect(card.locator(".mh-art img.on")).toBeVisible();
  const texts = await card.evaluate((root) => {
    const box = root.getBoundingClientRect();
    return [...root.querySelectorAll<HTMLElement>(".mh-kicker span, .mh-title button, .mh-last, .mh-nums dt, .mh-nums dd, .mh-nums small, .mh-marks span, .mh-of")].map((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const r = range.getBoundingClientRect();
      return { name: el.textContent ?? "", colour: getComputedStyle(el).color, x: r.left - box.left, y: r.top - box.top, w: r.width, h: r.height };
    });
  });
  const hide = await page.addStyleTag({ content: ".mh-body { visibility: hidden } .mh-art img { transition: none !important }" });
  const shot = (await card.screenshot()).toString("base64");
  await hide.evaluate((e) => (e as HTMLElement).remove());
  return page.evaluate(
    async ([png, list]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${png}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      const lum = (r: number, g: number, b: number) =>
        [r, g, b].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i]!, 0);
      return list.map((t) => {
        const data = ctx.getImageData(Math.max(0, Math.floor(t.x)), Math.max(0, Math.floor(t.y)), Math.max(1, Math.ceil(t.w)), Math.max(1, Math.ceil(t.h))).data;
        let behind = 0;
        for (let i = 0; i < data.length; i += 4) behind = Math.max(behind, lum(data[i]!, data[i + 1]!, data[i + 2]!));
        const [r = 0, g = 0, b = 0] = t.colour.match(/[\d.]+/g)!.map(Number);
        return { name: t.name, ratio: (lum(r, g, b) + 0.05) / (behind + 0.05) };
      });
    },
    [shot, texts] as const,
  );
}

for (const theme of ["dark", "light"]) {
  for (const width of [1440, 390]) {
    test(`text over bright, grey and dark covers is at least 4.5:1 (${theme}, ${width})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      for (const [name, colour] of [["Bright", "#ffffff"], ["Grey", "#8a8a8a"], ["Dark", "#101014"]] as const) {
        const g = await onTheGo(page, `${name} cover`);
        await cover(page, g.id, colour);
        await pin(page, g.id);
        await openMidnight(page, theme);
        await expect(heroTitle(page)).toHaveText(g.title);
        const found = await worstContrast(page);
        expect(found.length).toBeGreaterThan(8);
        for (const t of found) expect(t.ratio, `${name}: "${t.name}"`).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
}

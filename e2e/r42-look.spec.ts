/**
 * Round 42b: Now playing in its game's colours (Classic and Midnight), the calendar table and Settings commands on a
 * phone, and the New or older games card. Makes its own games through the API and removes them. Needs AUTH_MODE=none.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

const H = { "x-gt-client": "1" };
const STAMP = Date.now() % 100_000;
let made: number[] = [];
let settingsBefore: { statsYear: number | null; playing: { pinnedGameId: number | null } };

const post = async (page: Page, url: string, data: object) => {
  const res = await page.request.post(url, { headers: H, data });
  expect(res.ok(), `${url}: ${res.status()}`).toBeTruthy();
  return (await res.json()).result;
};
const get = async (page: Page, url: string) => (await page.request.get(url)).json();
const put = (page: Page, data: object) => page.request.put("api/settings", { headers: H, data });

test.beforeEach(async ({ page }) => {
  await page.goto("./");
  settingsBefore = await get(page, "api/settings");
  await put(page, { statsYear: null });
});
test.afterEach(async ({ page }) => {
  for (const id of made.splice(0)) await page.request.delete(`api/games/${id}`, { headers: H });
  await put(page, { statsYear: settingsBefore.statsYear, playing: { pinnedGameId: settingsBefore.playing.pinnedGameId } });
});

/** A game on the go with `minutes` logged today; `colour` gives it a flat banner, the worst case for text over it. */
async function game(page: Page, name: string, { colour, minutes = 30, ...more }: { colour?: string; minutes?: number; releaseYear?: number } = {}) {
  const title = `Zz e2e r42 ${name} ${STAMP}`;
  const id = (await post(page, "api/games", { title, hltbMainMin: 600, ...more })).id as number;
  made.push(id);
  if (colour) {
    const b64 = await page.evaluate((c) => {
      const el = document.createElement("canvas");
      el.width = 920;
      el.height = 430;
      const ctx = el.getContext("2d")!;
      ctx.fillStyle = c;
      ctx.fillRect(0, 0, el.width, el.height);
      return el.toDataURL("image/jpeg", 0.92).split(",")[1]!;
    }, colour);
    const res = await page.request.post(`api/games/${id}/art/custom?slot=banner`, { headers: { ...H, "content-type": "image/jpeg" }, data: Buffer.from(b64, "base64") });
    expect(res.ok(), `art: ${res.status()}`).toBeTruthy();
  }
  const pt = (await post(page, `api/games/${id}/start`, { target: "Main" })).playthrough.id as number;
  await post(page, `api/playthroughs/${pt}/sessions`, { duration: minutes });
  return { id, title };
}

async function open(page: Page, path: string, style: string, theme = "dark", extra: Record<string, string> = {}) {
  await page.addInitScript((ls) => Object.entries(ls).forEach(([k, v]) => localStorage.setItem(k, v)), { "gt-style": style, "gt-theme": theme, "gt.playing.view": "list", ...extra });
  await page.goto(path);
  await expect(page.locator("html")).toHaveAttribute("data-style", style);
}

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const row = (page: Page, id: number) => page.locator(`.pl-item[data-game-id="${id}"]`);
const hero = (page: Page) => page.locator("section.hero");

/** The lowest contrast of any text on the card against the pixels really behind it. */
async function worst(page: Page, card: Locator) {
  const texts = await card.evaluate((root) => {
    const box = root.getBoundingClientRect();
    const out: { text: string; colour: string; x: number; y: number; w: number; h: number }[] = [];
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const el = n.parentElement!;
      if (!n.textContent!.trim() || !el.checkVisibility() || el.closest("[aria-hidden='true'], :disabled")) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      const r = range.getBoundingClientRect();
      if (r.width > 2 && r.height > 2) out.push({ text: n.textContent!.trim().slice(0, 40), colour: getComputedStyle(el).color, x: r.left - box.left, y: r.top - box.top, w: r.width, h: r.height });
    }
    return out;
  });
  const hide = await page.addStyleTag({ content: "*, *::before, *::after { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; transition: none !important }" });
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
      const ctx = c.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0);
      // Any CSS colour, as the browser paints it.
      const one = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
      const lum = (r: number, g: number, b: number) =>
        [r, g, b].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i]!, 0);
      return list.map((t) => {
        one.clearRect(0, 0, 1, 1);
        one.fillStyle = t.colour;
        one.fillRect(0, 0, 1, 1);
        const [r = 0, g = 0, b = 0, a = 255] = one.getImageData(0, 0, 1, 1).data;
        const data = ctx.getImageData(Math.max(0, Math.floor(t.x)), Math.max(0, Math.floor(t.y)), Math.max(1, Math.floor(t.w)), Math.max(1, Math.floor(t.h))).data;
        let ratio = 21;
        for (let i = 0; i < data.length; i += 4) {
          const under = [data[i]!, data[i + 1]!, data[i + 2]!] as const;
          const [x, y, z] = [r, g, b].map((v, k) => (v * a + under[k]! * (255 - a)) / 255) as [number, number, number];
          const [hi, lo] = [lum(x, y, z), lum(...under)].sort((m, n) => n - m) as [number, number];
          ratio = Math.min(ratio, (hi + 0.05) / (lo + 0.05));
        }
        return { text: t.text, ratio };
      });
    },
    [shot, texts] as const,
  );
}

for (const style of ["classic", "midnight"])
  test(`${style}: a game with colourful art is tinted on Now playing; grey art or none is not`, async ({ page }) => {
    const red = await game(page, "Red", { colour: "#e0001a" });
    const grey = await game(page, "Grey", { colour: "#8a8a8a" });
    const bare = await game(page, "Bare");
    await put(page, { playing: { pinnedGameId: red.id } });
    await open(page, "playing", style);

    // The pinned game is the card on top, the others are rows under it.
    await expect(hero(page)).toHaveAttribute("data-tint", "");
    for (const g of [grey, bare]) {
      await expect(row(page, g.id)).toBeVisible();
      await expect(row(page, g.id)).not.toHaveAttribute("data-tint");
      expect(await row(page, g.id).evaluate((e) => getComputedStyle(e).backgroundImage)).toBe("none");
    }
    // Moved down into the list, the coloured game's row is tinted.
    await page.getByRole("button", { name: "Next game" }).click();
    await expect(row(page, red.id)).toHaveAttribute("data-tint", "");
    expect(await row(page, red.id).evaluate((e) => getComputedStyle(e).backgroundImage)).toContain("gradient");
  });

for (const style of ["classic", "midnight"])
  for (const theme of ["dark", "light"])
    test(`${style} ${theme}: text on a tinted card stays at least 4.5:1`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.emulateMedia({ reducedMotion: "reduce" });
      const games = [];
      for (const [name, colour] of [["Red", "#ff0000"], ["Yellow", "#ffee00"], ["Green", "#00ff40"], ["Blue", "#0030ff"]] as const) games.push(await game(page, name, { colour }));
      for (const g of games) {
        await put(page, { playing: { pinnedGameId: g.id } });
        await open(page, "playing", style, theme);
        // First as the card on top, then, moved on from, as a row.
        await expect(hero(page)).toContainText(g.title);
        for (const card of [hero(page), row(page, g.id)]) {
          if ((await card.count()) === 0) await page.getByRole("button", { name: "Next game" }).click();
          await expect(card).toHaveAttribute("data-tint", "");
          const found = await worst(page, card);
          expect(found.length).toBeGreaterThan(2);
          for (const t of found) expect(t.ratio, `${g.title}: "${t.text}"`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });

test("the dashboard's current game is tinted in Classic", async ({ page }) => {
  const g = await game(page, "Dash", { colour: "#0a7d5a" });
  await put(page, { playing: { pinnedGameId: g.id } });
  // Continue playing and Where you left off are off in Classic until added.
  await open(page, "./", "classic", "dark", { "gt.dashboard.layout": JSON.stringify({ vis: { continue: true, leftoff: true } }) });
  await expect(page.locator(".home section.hc[data-tint]")).toBeVisible();
  await expect(page.locator(".home section.lo[data-tint]")).toBeVisible();
});

test("the switch in Appearance turns the tint off, and Lamplight and Handheld have no switch or tint", async ({ page }) => {
  const g = await game(page, "Switch", { colour: "#e0001a" });
  await put(page, { playing: { pinnedGameId: g.id } });
  await open(page, "settings#appearance", "classic", "dark", {});
  const toggle = page.getByRole("switch", { name: "Tint with the art" });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await page.goto("playing");
  await expect(hero(page)).toContainText(g.title);
  await expect(page.locator("[data-tint]")).toHaveCount(0);
});

for (const style of ["lamplight", "handheld"])
  test(`${style}: no tint from this setting`, async ({ page }) => {
    const g = await game(page, "Other look", { colour: "#e0001a" });
    await put(page, { playing: { pinnedGameId: g.id } });
    await open(page, "playing", style);
    await expect(page.getByText(g.title).first()).toBeVisible();
    await expect(page.locator("[data-tint]")).toHaveCount(0);
    await page.goto("settings#appearance");
    await expect(page.getByRole("heading", { name: "Appearance" })).toBeVisible();
    await expect(page.getByRole("switch", { name: "Tint with the art" })).toHaveCount(0);
  });

for (const width of [390, 320, 1280])
  test(`the calendar table at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const long = await game(page, "with a very long name that keeps going on well past the edge of a phone");
    await open(page, "calendar?view=month", "classic");
    await page.getByRole("button", { name: "Table", exact: true }).click();
    const line = page.locator(".cal-table tbody tr", { hasText: long.title });
    await expect(line).toBeVisible();
    const full = line.locator(".cal-d-full");
    await expect(full).toHaveText(/^\w+day \d{1,2} \w+$/);
    // Screen readers get the full date only.
    await expect(line.locator(".cal-d-brief")).toHaveAttribute("aria-hidden", "true");
    if (width > 640) {
      await expect(line.locator(".cal-d-brief")).toBeHidden();
      expect((await full.boundingBox())!.width).toBeGreaterThan(20);
      return;
    }
    await expect(line.locator(".cal-d-brief")).toHaveText(/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2} [A-Z][a-z]{2}$/);
    expect((await full.boundingBox())!.width).toBeLessThanOrEqual(1);
    const names = line.locator(".cal-table-g");
    expect((await names.boundingBox())!.height).toBeGreaterThan(50);
    expect(await names.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
    expect(await page.locator(".cal-table").evaluate((t) => t.getBoundingClientRect().right - window.innerWidth)).toBeLessThanOrEqual(0);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });

for (const width of [390, 320])
  test(`Settings commands scroll in their own box at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await open(page, "settings#time", "classic");
    await page.locator(".ts-src h4", { hasText: "Prism, Heroic and Lutris" }).click();
    const boxes = page.locator(".ts-code:visible");
    await expect(boxes.first()).toBeVisible();
    expect(await boxes.count()).toBeGreaterThan(2);
    for (const box of await boxes.all()) {
      const fit = await box.evaluate((b) => {
        const pre = b.querySelector("pre")!;
        const copy = b.querySelector("button")!.getBoundingClientRect();
        return { space: getComputedStyle(pre).whiteSpace, lines: pre.textContent!.trim().split("\n").length, height: pre.clientHeight, right: b.getBoundingClientRect().right, copyRight: copy.right, copyWidth: copy.width, tab: pre.tabIndex };
      });
      expect(fit.space).toBe("pre");
      // As tall as its lines: nothing wrapped.
      expect(fit.height).toBeLessThan(20 * fit.lines + 30);
      expect(fit.right).toBeLessThanOrEqual(width);
      expect(fit.copyRight).toBeLessThanOrEqual(width);
      expect(fit.copyWidth).toBeGreaterThan(40);
      expect(fit.tab).toBe(0);
    }
    const first = boxes.first().locator("pre");
    await first.focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => first.evaluate((e) => e.scrollLeft)).toBeGreaterThan(0);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });

const card = (page: Page) => page.locator(".home .chart-card", { has: page.getByRole("heading", { name: "New or older games" }) });
/** The card on a dashboard of its own; by default it is under Stats, Genres. */
const ADDED = { "gt.dashboard.layout": JSON.stringify({ v: 2, order: [], vis: { releaseage: true }, size: {} }) };
const time = (m: number) => `${Math.floor(m / 60).toLocaleString("en-GB")}h ${String(m % 60).padStart(2, "0")}m`;
type Split = { year: number; total: number; groups: { id: string; label: string; minutes: number }[] };

test("New or older games counts this year's play time by how old each game was", async ({ page }) => {
  const split = async () => ((await get(page, "api/stats/insights")) as { releaseAge: Split }).releaseAge;
  const before = await split();
  const year = before.year;
  const added: [string, number, number | undefined][] = [["new", 11, year], ["recent", 22, year - 1], ["older", 33, year - 5], ["classic", 44, year - 15], ["unknown", 55, undefined]];
  for (const [id, minutes, releaseYear] of added) await game(page, `age ${id}`, { minutes, releaseYear });
  const after = await split();
  const of = (s: Split, id: string) => s.groups.find((g) => g.id === id)?.minutes ?? 0;
  for (const [id, minutes] of added) expect(of(after, id) - of(before, id), id).toBe(minutes);
  expect(after.total - before.total).toBe(165);

  await open(page, "./", "classic", "dark", ADDED);
  const rows = card(page).locator(".sm .row");
  await expect(rows).toHaveCount(after.groups.length);
  for (const [i, g] of after.groups.entries()) {
    await expect(rows.nth(i)).toContainText(g.label);
    await expect(rows.nth(i)).toContainText(time(g.minutes));
    await expect(rows.nth(i)).toContainText(`${Math.round((g.minutes / after.total) * 100)}%`);
  }
  await card(page).getByRole("button", { name: "Table" }).click();
  await expect(card(page).locator("tbody tr")).toHaveCount(after.groups.length);
});

test("New or older games says it in one sentence, and says when there is nothing", async ({ page }) => {
  const groups = (older: number, rest: number) => [["new", "Out that year", rest], ["recent", "1 to 2 years old", 0], ["older", "3 to 9 years old", older], ["classic", "10 years or older", 0]].map(([id, label, minutes]) => ({ id, label, minutes }));
  let releaseAge = { year: 2026, total: 100, groups: groups(75, 25) };
  await page.route(/\/api\/stats\/insights/, async (r) => {
    const res = await r.fetch();
    await r.fulfill({ response: res, json: { ...((await res.json()) as object), releaseAge } });
  });
  await open(page, "./", "classic", "dark", ADDED);
  await expect(card(page)).toContainText("Most of your 2026 play time went to games 3 to 9 years old.");
  await expect(card(page).locator(".sm .row")).toHaveCount(4);
  await expect(card(page)).not.toContainText("No release year");

  releaseAge = { year: 2026, total: 0, groups: groups(0, 0) };
  await page.reload();
  await expect(card(page)).toContainText("No play time in 2026 yet.");
  await expect(card(page).locator(".sm")).toHaveCount(0);
});

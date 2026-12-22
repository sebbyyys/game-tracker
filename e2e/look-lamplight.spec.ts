/** Lamplight: the dashboard over the art, the bar along the bottom, the Backlog sleeve and Completed's salon hang. */
import { expect, test, type Page } from "@playwright/test";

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
/** A game on the go with time logged today, pinned so it has the dashboard. */
async function onTheGo(page: Page, name: string) {
  const title = `AAA ${name} ${STAMP}`;
  const id = (await post(page, "api/games", { title })).id as number;
  made.push(id);
  const pt = (await post(page, `api/games/${id}/start`, { target: "Main" })).playthrough.id as number;
  await post(page, `api/playthroughs/${pt}/sessions`, { duration: 30 });
  await page.request.put("api/settings", { headers: HEADERS, data: { playing: { pinnedGameId: id } } });
  return { id, title, pt };
}
/** Gives a game a very bright cover, the hardest thing to put words on. */
async function brightArt(page: Page, id: number) {
  const base64 = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 920;
    c.height = 430;
    const g = c.getContext("2d")!;
    const fill = g.createLinearGradient(0, 0, 920, 430);
    fill.addColorStop(0, "#ffffff");
    fill.addColorStop(0.5, "#fff3a8");
    fill.addColorStop(1, "#dff6ff");
    g.fillStyle = fill;
    g.fillRect(0, 0, 920, 430);
    return c.toDataURL("image/png").split(",")[1]!;
  });
  const res = await page.request.post(`api/games/${id}/art/custom`, { headers: { ...HEADERS, "content-type": "image/png" }, data: Buffer.from(base64, "base64") });
  expect(res.ok(), `art: ${res.status()}`).toBeTruthy();
}

/** The look is kept the way Settings keeps it, so it stays on across every page the test opens. */
async function openIn(page: Page, path = "./", theme: "dark" | "light" = "dark") {
  await page.addInitScript((t) => {
    localStorage.setItem("gt-style", "lamplight");
    localStorage.setItem("gt-theme", t);
  }, theme);
  await page.goto(path);
  await expect(page.locator("html")).toHaveAttribute("data-style", "lamplight");
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** The lowest contrast of each line matched by `selectors`, against the pixels painted behind it. */
async function contrast(page: Page, selectors: string[]) {
  const texts = await page.evaluate((list) => {
    const cv = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const rgba = (c: string) => {
      cv.clearRect(0, 0, 1, 1);
      cv.fillStyle = c;
      cv.fillRect(0, 0, 1, 1);
      return [...cv.getImageData(0, 0, 1, 1).data];
    };
    return list.flatMap((sel) =>
      [...document.querySelectorAll<HTMLElement>(sel)].flatMap((el) => {
        if (!el.checkVisibility({ visibilityProperty: true })) return [];
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        const color = rgba(getComputedStyle(el).color);
        const out: { sel: string; color: number[]; box: number[] }[] = [];
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          if (n.parentElement!.offsetWidth <= 1) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          for (const b of range.getClientRects()) if (b.width > 4 && b.height > 4 && b.top >= 0 && b.bottom < innerHeight && b.right <= innerWidth) out.push({ sel, color, box: [b.left, b.top, b.width, b.height] });
        }
        return out;
      }),
    );
  }, selectors);
  const hide = await page.addStyleTag({ content: "*, *::before, *::after { color: transparent !important; -webkit-text-fill-color: transparent !important; caret-color: transparent !important; transition: none !important; } main svg, main kbd { visibility: hidden !important; }" });
  const shot = (await page.screenshot({ scale: "css" })).toString("base64");
  await hide.evaluate((el) => (el as Element).remove());
  return page.evaluate(
    async ({ shot, texts }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${shot}`;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext("2d", { willReadFrequently: true })!;
      g.drawImage(img, 0, 0);
      const lum = (rgb: number[]) => rgb.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i]!, 0);
      return texts.map((t) => {
        const [x, y, w, h] = t.box.map(Math.round) as [number, number, number, number];
        const d = g.getImageData(x, y + Math.round(h * 0.15), Math.max(1, w), Math.max(1, Math.round(h * 0.7))).data;
        const a = t.color[3]! / 255;
        const all: number[] = [];
        for (let i = 0; i < d.length; i += 12) {
          const back = [d[i]!, d[i + 1]!, d[i + 2]!];
          const [p, q] = [lum(back.map((v, k) => t.color[k]! * a + v * (1 - a))), lum(back)];
          all.push((Math.max(p, q) + 0.05) / (Math.min(p, q) + 0.05));
        }
        all.sort((m, n) => m - n);
        return { sel: t.sel, ratio: all[Math.floor(all.length * 0.02)]! };
      });
    },
    { shot, texts },
  );
}

test.beforeEach(async ({ page }) => {
  await signIn(page);
  pinnedBefore = (await (await page.request.get("api/settings")).json()).playing.pinnedGameId;
});
test.afterEach(async ({ page }) => {
  for (const id of made.splice(0)) await page.request.delete(`api/games/${id}`, { headers: HEADERS });
  await page.request.put("api/settings", { headers: HEADERS, data: { playing: { pinnedGameId: pinnedBefore } } });
});

test("no page scrolls sideways at 1440, 390 and 360", async ({ page }) => {
  test.setTimeout(150_000);
  await onTheGo(page, "A rather long title that has to wrap or be cut with an ellipsis somewhere on every page");
  await openIn(page);
  for (const width of [1440, 390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    for (const path of ["./", "backlog", "completed", "playing", "wishlist", "calendar", "achievements", "settings"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.waitForLoadState("networkidle");
      expect(await sideways(page), `${path} at ${width}`).toBeLessThanOrEqual(0);
    }
  }
});

for (const theme of ["dark", "light"] as const) {
  test(`words over a bright cover stay readable (${theme})`, async ({ page }) => {
    const g = await onTheGo(page, "Bright");
    await brightArt(page, g.id);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openIn(page, "./", theme);
    for (const [width, height] of [[1440, 900], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      await page.goto("./");
      await expect(page.locator(".ll-title")).toContainText(g.title);
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(600);
      const lines = await contrast(page, [".page-head h1", ".page-head p", ".page-head .btn", ".ll-tonight-l", ".ll-title button", ".ll-facts", ".ll-meter-text span", "p.ll-meter-text", ".ll-synced"]);
      expect(lines.length).toBeGreaterThan(3);
      for (const l of lines) expect(l.ratio, `${l.sel} at ${width}`).toBeGreaterThanOrEqual(4.5);
    }
    // Now playing puts the title over the same cover.
    await onTheGo(page, "Second");
    await page.request.put("api/settings", { headers: HEADERS, data: { playing: { pinnedGameId: g.id } } });
    for (const [width, height] of [[1440, 900], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      await page.goto("playing");
      await expect(page.locator(".hero-title")).toHaveText(g.title);
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(600);
      const lines = await contrast(page, [".hero-title button"]);
      expect(lines.length).toBeGreaterThan(0);
      for (const l of lines) expect(l.ratio, `Now playing title at ${width}`).toBeGreaterThanOrEqual(4.5);
    }
  });
}

test("the bar waits for the hero to leave, logs time and holds the timer", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const g = await onTheGo(page, "Bar");
  await openIn(page);
  const bar = page.getByRole("region", { name: "Current game" });
  await expect(page.locator(".ll-title")).toContainText(g.title);
  await expect(page.locator("main").getByRole("button", { name: "Log time" })).toHaveCount(1);
  await expect(bar).toBeHidden();
  await expect(page.getByRole("button", { name: /^\+(15m|30m|1h)$/ })).toHaveCount(0);

  await page.goto("backlog");
  await expect(bar).toBeVisible();
  await expect(bar).toContainText(g.title);
  await bar.getByRole("button", { name: "Log time" }).click();
  await expect(page.getByRole("dialog", { name: "Log time" })).toBeVisible();
  await page.keyboard.press("Escape");

  // Start a timer from the game's menu; the bar shows the clock, and Discard leaves no time behind.
  await bar.getByRole("button", { name: new RegExp(g.title) }).click();
  const drawer = page.getByRole("dialog", { name: g.title });
  await expect(drawer).toBeVisible();
  // Lamplight has no quick-add buttons, so the panel keeps the timer under More.
  await drawer.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Start timer" }).click();
  await page.keyboard.press("Escape");
  await expect(bar.getByRole("timer")).toBeVisible();
  await expect(page.getByRole("timer")).toHaveCount(1);
  await expect(bar.getByRole("button", { name: "Stop and save" })).toBeVisible();
  await bar.getByRole("button", { name: "Discard the timer" }).click();
  await bar.getByRole("button", { name: "Really discard the timer?" }).click();
  await expect(bar.getByRole("timer")).toHaveCount(0);
  const detail = await (await page.request.get(`api/games/${g.id}`)).json();
  expect(detail.playthroughs[0].playedMin).toBe(30);
});

test("the bar sits above the phone's tabs", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await onTheGo(page, "Phone bar");
  await openIn(page, "backlog");
  const bar = page.getByRole("region", { name: "Current game" });
  await expect(bar).toBeVisible();
  const [a, b] = [(await bar.boundingBox())!, (await page.locator(".tabbar").boundingBox())!];
  expect(a.y + a.height).toBeLessThanOrEqual(b.y + 1);
  for (const button of await bar.getByRole("button").all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test("the backlog sleeve follows the pointer and the keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openIn(page, "backlog");
  const sleeve = page.getByRole("complementary", { name: "Preview" });
  const rows = page.locator(".bl-table tbody tr[data-game-id]");
  const title = (i: number) => rows.nth(i).locator(".ttl .t").first().innerText();
  await expect(sleeve.getByRole("heading", { level: 2 })).toHaveText(await title(0));
  await rows.nth(2).hover();
  await expect(sleeve.getByRole("heading", { level: 2 })).toHaveText(await title(2));

  await page.mouse.move(0, 0);
  await page.locator(".bl-table .tw").focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press("j");
  const kb = page.locator(".bl-table tr.is-kb .ttl .t").first();
  await expect(sleeve.getByRole("heading", { level: 2 })).toHaveText(await kb.innerText());

  await sleeve.getByRole("button", { name: "Start playing" }).click();
  await expect(page.getByRole("dialog", { name: "Start playing" })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();

  await page.setViewportSize({ width: 1000, height: 900 });
  await expect(sleeve).toBeHidden();
});

test("Completed opens as a salon hang until another view is picked", async ({ page }) => {
  await openIn(page, "completed");
  const switcher = page.getByRole("group", { name: "View" });
  await expect(switcher.getByRole("button", { name: "Salon view" })).toHaveAttribute("aria-pressed", "true");
  const hung = page.locator(".is-salon .gl-open");
  await expect(hung.first()).toBeVisible();

  // Arrow keys walk the pictures and Enter opens one.
  await hung.first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(hung.nth(1)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");

  await switcher.getByRole("button", { name: "Table view" }).click();
  await page.reload();
  await expect(switcher.getByRole("button", { name: "Table view" })).toHaveAttribute("aria-pressed", "true");

  // A stored salon reads as the wall in a look that has none.
  await switcher.getByRole("button", { name: "Salon view" }).click();
  await page.goto("completed?style=classic");
  await expect(switcher.getByRole("button", { name: "Salon view" })).toHaveCount(0);
  await expect(switcher.getByRole("button", { name: "Wall view" })).toHaveAttribute("aria-pressed", "true");
});

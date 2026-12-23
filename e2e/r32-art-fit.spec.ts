/**
 * Round 32, phone: a tall cover and a wide banner per game, and where each is held when a spot crops it. Uses made-up
 * games and pictures drawn in the browser; every game is deleted again. Needs AUTH_MODE=none, or E2E_PASSWORD.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: "block" });

const HEADERS = { "x-gt-client": "1" };
const STAMP = Date.now() % 100_000;
const made: number[] = [];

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

/** A made-up game finished today, so it opens the Completed wall. */
async function finished(page: Page, name: string) {
  const title = `AAA ${name} ${STAMP}`;
  const id = (await post(page, "api/games", { title })).id as number;
  made.push(id);
  await post(page, `api/games/${id}/complete`, { score: 9 });
  return { id, title };
}

/** A plain two-colour picture of the given size. */
async function picture(page: Page, width: number, height: number) {
  const b64 = await page.evaluate(
    ([w, h]) => {
      const c = Object.assign(document.createElement("canvas"), { width: w, height: h });
      const x = c.getContext("2d")!;
      x.fillStyle = "#1d4ed8";
      x.fillRect(0, 0, w!, h!);
      x.fillStyle = "#ffd34d";
      x.fillRect(w! * 0.6, h! * 0.15, w! * 0.3, h! * 0.3);
      return c.toDataURL("image/png").split(",")[1]!;
    },
    [width, height] as const,
  );
  return { name: `${width}x${height}.png`, mimeType: "image/png", buffer: Buffer.from(b64, "base64") };
}

async function upload(page: Page, id: number, slot: "cover" | "banner") {
  const file = slot === "cover" ? await picture(page, 600, 900) : await picture(page, 920, 430);
  const res = await page.request.post(`api/games/${id}/art/custom?slot=${slot}`, { headers: HEADERS, multipart: { file } });
  expect(res.ok(), `${slot}: ${res.status()}`).toBeTruthy();
}

const prefs = async (page: Page, id: number) => (await (await page.request.get(`api/games/${id}`)).json()).game.artPrefs;
const patch = async (page: Page, id: number, data: object) => expect((await page.request.patch(`api/games/${id}`, { headers: HEADERS, data })).ok()).toBeTruthy();

async function openArt(page: Page, g: { id: number; title: string }) {
  await page.goto(`completed?game=${g.id}`);
  const drawer = page.getByRole("dialog", { name: g.title });
  await drawer.getByRole("tab", { name: "Edit" }).click();
  const art = drawer.getByRole("group", { name: "Art" });
  await art.scrollIntoViewIfNeeded();
  return art;
}

/** The wall's tile for one game, scrolled into sight so its lazy pictures load. */
async function tile(page: Page, title: string) {
  await page.evaluate(() => localStorage.setItem("gt.completed.view", "wall"));
  await page.goto("completed");
  const card = page.locator(".gl-wall .gl-card").filter({ hasText: title });
  await card.scrollIntoViewIfNeeded();
  return card.locator(".cw-img");
}

/** A finger dragged across the box, as fractions of its width and height. */
async function drag(page: Page, box: Locator, from: [number, number], to: [number, number]) {
  const b = (await box.boundingBox())!;
  const at = (f: number, p: [number, number], q: [number, number]) => [{ x: b.x + b.width * (p[0] + (q[0] - p[0]) * f), y: b.y + b.height * (p[1] + (q[1] - p[1]) * f) }];
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0, from, to) });
  for (let i = 1; i <= 8; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(i / 8, from, to) });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

test.beforeEach(async ({ page }) => {
  await signIn(page);
});
test.afterEach(async ({ page }) => {
  for (const id of made.splice(0)) await page.request.delete(`api/games/${id}`, { headers: HEADERS });
});

test("both slots upload from the Edit tab, side by side, and each spot takes the picture that fits", async ({ page }) => {
  const g = await finished(page, "Slots");
  const art = await openArt(page, g);
  for (const [slot, noun, w, h] of [["cover", "cover", 600, 900], ["banner", "banner", 920, 430]] as const) {
    await art.getByRole("button", { name: `Set ${noun}…` }).click();
    const dlg = page.getByRole("dialog", { name: `Set ${noun}` });
    await dlg.getByLabel("Or choose a file").setInputFiles(await picture(page, w, h));
    await dlg.getByRole("button", { name: `Save ${noun}` }).click();
    await expect(dlg).toBeHidden();
    await expect(art.locator(`[data-slot="${slot}"] .art-box img`)).toHaveAttribute("src", new RegExp(`slot=${slot}`));
  }
  await expect(art.getByRole("status")).toHaveText("Your own cover and banner");
  expect(await prefs(page, g.id)).toMatchObject({ cover: true, banner: true, coverFocus: null, bannerFocus: null });

  const [tall, wide] = await Promise.all(["cover", "banner"].map(async (s) => (await art.locator(`[data-slot="${s}"]`).boundingBox())!));
  expect(Math.abs(tall!.y - wide!.y)).toBeLessThan(2);
  expect(wide!.x).toBeGreaterThan(tall!.x + tall!.width - 1);
  for (const b of await art.locator(".dw-slot-btns button").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

  await expect((await tile(page, g.title)).locator("img.cw-pic.on")).toHaveAttribute("src", /slot=cover/);

  await page.evaluate(() => localStorage.setItem("gt.completed.view", "table"));
  await page.goto("completed");
  await expect(page.locator("main img[src*='slot=banner']").first()).toBeAttached();

  // Removing one leaves the other, which then serves both kinds of spot.
  const again = await openArt(page, g);
  await again.getByRole("button", { name: "Remove custom cover" }).click();
  await expect(again.getByRole("status")).toHaveText("Your own banner");
  await expect((await tile(page, g.title)).locator("img.cw-pic.on")).toHaveAttribute("src", /slot=banner/);
});

test("Adjust sets the focus point by finger and by keyboard, saves, undoes and resets", async ({ page }) => {
  const g = await finished(page, "Focus");
  await upload(page, g.id, "banner");
  const art = await openArt(page, g);
  await art.getByRole("button", { name: "Adjust banner" }).click();
  const dlg = page.getByRole("dialog", { name: "Adjust banner" });
  const pick = dlg.getByRole("button", { name: /^Focus point/ });
  await expect(pick).toHaveAccessibleName(/50% across and 50% down/);
  await expect(pick.locator("img")).toBeVisible();
  await expect.poll(async () => (await pick.boundingBox())!.height).toBeGreaterThan(80);
  // Wait for the sheet to finish sliding in before measuring where to touch.
  await expect.poll(async () => dlg.evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => a.playState === "running").length)).toBe(0);

  const before = (await pick.boundingBox())!;
  await drag(page, pick, [0.5, 0.5], [0.2, 0.9]);
  await expect(pick).toHaveAccessibleName(/(19|20|21)% across and (89|90|91)% down/);
  // The finger moved the point, not the sheet.
  expect(Math.abs((await pick.boundingBox())!.y - before.y)).toBeLessThan(2);
  await expect(dlg).toBeVisible();

  await dlg.getByRole("button", { name: "Reset" }).click();
  await expect(pick).toHaveAccessibleName(/50% across and 50% down/);
  await pick.focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Shift+ArrowDown");
  await expect(pick).toHaveAccessibleName(/48% across and 60% down/);
  for (const frame of await dlg.locator(".adj-frame img").all()) await expect(frame).toHaveCSS("object-position", "48% 60%");
  await dlg.getByRole("slider", { name: "Zoom" }).fill("1.5");
  await dlg.getByRole("button", { name: "Save position" }).click();
  await expect(dlg).toBeHidden();
  expect((await prefs(page, g.id)).bannerFocus).toEqual({ x: 48, y: 60, zoom: 1.5, fit: "fill" });

  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await prefs(page, g.id)).bannerFocus).toBeNull();
});

test("a wide picture alone fills the wall tile around its focus; the blurred bars only when asked for", async ({ page }) => {
  const g = await finished(page, "Wall");
  await upload(page, g.id, "banner");

  let box = await tile(page, g.title);
  await expect(box.locator("img.cw-pic.on")).toHaveCSS("object-fit", "cover");
  await expect(box.locator(".cw-bg")).toHaveCount(0);
  const size = await box.locator("img.cw-pic").evaluate((el) => [el.clientWidth, el.clientHeight, el.parentElement!.clientWidth, el.parentElement!.clientHeight]);
  expect(size[0]).toBe(size[2]);
  expect(size[1]).toBe(size[3]);

  await patch(page, g.id, { bannerFocus: { x: 80, y: 30, zoom: 1.5, fit: "fill" } });
  box = await tile(page, g.title);
  await expect(box.locator("img.cw-pic.on")).toHaveCSS("object-position", "80% 30%");
  await expect(box.locator("img.cw-pic.on")).toHaveCSS("scale", "1.5");

  const art = await openArt(page, g);
  await art.getByRole("button", { name: "Adjust banner" }).click();
  const dlg = page.getByRole("dialog", { name: "Adjust banner" });
  await dlg.getByRole("checkbox", { name: /Show whole image/ }).check();
  await dlg.getByRole("button", { name: "Save position" }).click();
  await expect(dlg).toBeHidden();

  box = await tile(page, g.title);
  await expect(box.locator("img.cw-pic.on")).toHaveCSS("object-fit", "contain");
  await expect(box.locator(".cw-bg")).toHaveCount(1);
});

/**
 * The app's own icons: each look draws them its own way, changing look redraws them at once, Handheld's blocks land on whole
 * pixels, and the empty Backlog, Now playing and Wishlist pages have a drawing. The empty lists are answered by the test; the one
 * game it needs is made here and removed again. Needs AUTH_MODE=none.
 */
import { expect, test, type Page } from "@playwright/test";

const H = { "x-gt-client": "e2e" };
const LOOKS = [
  { id: "classic", name: "Classic", draw: "line" },
  { id: "midnight", name: "Midnight", draw: "duo" },
  { id: "lamplight", name: "Lamplight", draw: "solid" },
  { id: "handheld", name: "Handheld", draw: "tiles" },
] as const;

const look = (page: Page, style: string) =>
  page.addInitScript((s) => {
    localStorage.setItem("gt-style", s);
    localStorage.setItem("gt-theme", "dark");
  }, style);

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  return errors;
}

/** A tracker with nothing in it, as far as the lists and counts go. */
async function emptyLists(page: Page) {
  const today = new Date().toLocaleDateString("sv");
  await page.route("**/api/counts", (r) => r.fulfill({ json: { backlog: 0, playing: 0, completed: 0, lookupPending: 0, wishlist: 0 } }));
  for (const view of ["backlog", "playing", "completed"]) await page.route(`**/api/views/${view}`, (r) => r.fulfill({ json: { today, rows: [] } }));
  await page.route("**/api/wishlist", (r) => r.fulfill({ json: { items: [] } }));
}

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const { id, draw } of LOOKS) {
  test(`${id} draws the menu and the phone bar in its own style`, async ({ page }) => {
    const errors = watchErrors(page);
    await look(page, id);
    await page.goto("./");
    const menu = page.locator(".nv > svg.own");
    await expect(menu).toHaveCount(9);
    for (const icon of await menu.all()) await expect(icon).toHaveClass(new RegExp(`\\bown-${draw}\\b`));
    await expect(menu.first()).toHaveCSS("width", draw === "tiles" ? "18px" : "20px");

    await page.setViewportSize({ width: 390, height: 844 });
    const bar = page.locator(".tabbar .tb:not(.tb-add) > svg.i.own");
    await expect(bar.first()).toBeVisible();
    for (const icon of await bar.all()) await expect(icon).toHaveClass(new RegExp(`\\bown-${draw}\\b`));
    await expect(bar.first()).toHaveCSS("width", draw === "tiles" ? "18px" : "20px");
    // The pill round the icon is the same size in every look.
    expect(await bar.first().boundingBox()).toMatchObject({ width: 54, height: 30 });
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    expect(errors).toEqual([]);
  });
}

test("changing the look redraws the icons without a reload", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("./settings");
  const icon = page.locator(".nv > svg.own").first();
  await expect(icon).toHaveClass(/\bown-line\b/);
  await page.evaluate(() => ((window as unknown as { stayed: boolean }).stayed = true));
  const styles = page.getByRole("radiogroup", { name: "Style" });
  for (const { name, draw } of [...LOOKS.slice(1), LOOKS[0]]) {
    await styles.getByRole("radio", { name }).check();
    await expect(icon).toHaveClass(new RegExp(`\\bown-${draw}\\b`));
    await expect(icon).toHaveAttribute("viewBox", draw === "tiles" ? "0 0 9 9" : "0 0 24 24");
  }
  expect(await page.evaluate(() => (window as unknown as { stayed?: boolean }).stayed)).toBe(true);
  expect(errors).toEqual([]);
});

test("in Handheld every block icon is a whole number of pixels per block, and small ones are solid", async ({ page }) => {
  const errors = watchErrors(page);
  await look(page, "handheld");
  const res = await page.request.post("api/games", { headers: H, data: { title: `Zz e2e Icons ${Date.now() % 100_000}` } });
  expect(res.ok()).toBeTruthy();
  const { result } = (await res.json()) as { result: { id: number } };
  const odd = () =>
    page.locator("svg.own-tiles").evaluateAll((all) => all.map((s) => getComputedStyle(s).width).filter((w) => w !== "auto" && parseFloat(w) % 9 !== 0));
  try {
    for (const path of ["./", "playing", "backlog", "completed", "lists", "wishlist", "calendar", "achievements", "activity", "settings"]) {
      await page.goto(path);
      await expect(page.locator("h1").first()).toBeVisible();
      await page.waitForLoadState("networkidle");
      expect(await odd(), path).toEqual([]);
    }
    await page.goto(`backlog?game=${result.id}`);
    const panel = page.getByRole("dialog").first();
    const start = panel.getByRole("button", { name: "Start playing" });
    await expect(start.locator("svg.own")).toHaveClass(/\bown-solid\b/);
    expect(await odd()).toEqual([]);
  } finally {
    await page.request.delete(`api/games/${result.id}`, { headers: H });
  }
  expect(errors).toEqual([]);
});

const EMPTY = [
  { path: "backlog", art: "backlog", title: "Your backlog is empty" },
  { path: "playing", art: "playing", title: "Nothing on the go." },
  { path: "wishlist", art: "wishlist", title: "Your wishlist is empty" },
] as const;

for (const { id } of LOOKS) {
  test(`${id}: the empty Backlog, Now playing and Wishlist pages each show their drawing`, async ({ page }) => {
    const errors = watchErrors(page);
    await look(page, id);
    await emptyLists(page);
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 844 });
      for (const e of EMPTY) {
        await page.goto(e.path);
        await expect(page.getByRole("heading", { name: e.title })).toBeVisible();
        const art = page.locator(`.state svg.empty-art[data-art="${e.art}"]`);
        await expect(art).toBeVisible();
        await expect(art).toHaveAttribute("aria-hidden", "true");
        expect((await art.boundingBox())!.width).toBeLessThanOrEqual(width === 390 ? 160 : 220);
        expect(await sideways(page), `${e.path} at ${width}`).toBeLessThanOrEqual(0);
      }
    }
    expect(errors).toEqual([]);
  });
}

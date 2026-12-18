/** Now playing top section: carousel, cover strip, keyboard, and the pin that persists and becomes the default. Read-only on the dev data. */
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });

const slideTitle = (page: Page) => page.locator(".hero-slide .hero-title").innerText();
const count = (page: Page) => page.locator(".hero-count");

async function open(page: Page) {
  await page.goto("./");
  await page.evaluate(() => {
    localStorage.removeItem("gt.playing.pinned");
    localStorage.removeItem("gt.playing.kind");
    sessionStorage.setItem("gt-play-sort", "recent");
  });
  await page.goto("playing");
  await expect(page.locator("section.hero")).toBeVisible();
}

test("arrows and the cover strip switch slides without changing the pin", async ({ page }) => {
  await open(page);
  const n = await page.locator(".hero-strip li").count();
  expect(n).toBeGreaterThan(1);
  await expect(count(page)).toHaveText(`1 of ${n}`);
  const first = await slideTitle(page);
  await page.getByRole("button", { name: "Next game" }).click();
  await expect(count(page)).toHaveText(`2 of ${n}`);
  expect(await slideTitle(page)).not.toBe(first);
  await page.getByRole("button", { name: "Previous game" }).click();
  expect(await slideTitle(page)).toBe(first);
  await page.getByRole("button", { name: "Previous game" }).click();
  await expect(count(page)).toHaveText(`${n} of ${n}`);
  const last = await slideTitle(page);
  await page.locator(".hero-thumb").first().click();
  await expect(count(page)).toHaveText(`1 of ${n}`);
  expect(await slideTitle(page)).toBe(first);
  await page.locator(".hero-thumb").nth(n - 1).click();
  expect(await slideTitle(page)).toBe(last);
  expect(await page.evaluate(() => localStorage.getItem("gt.playing.pinned"))).toBeNull();
  expect(((await (await page.request.get("api/settings")).json()).playing.pinnedGameId ?? null)).toBeNull();
  await page.reload();
  await expect(page.locator(".hero-count")).toHaveText(`1 of ${n}`);
});

test("Left and Right arrow keys move between games when the top section has focus", async ({ page }) => {
  await open(page);
  const n = await page.locator(".hero-strip li").count();
  await page.locator("section.hero").focus();
  await page.keyboard.press("ArrowRight");
  await expect(count(page)).toHaveText(`2 of ${n}`);
  await page.keyboard.press("ArrowLeft");
  await expect(count(page)).toHaveText(`1 of ${n}`);
});

test("a pinned game persists over reload, becomes the default, and unpinning restores the most recent", async ({ page }) => {
  await open(page);
  const n = await page.locator(".hero-strip li").count();
  const recent = await slideTitle(page);
  await page.getByRole("button", { name: "Next game" }).click();
  const other = await slideTitle(page);
  await page.getByRole("button", { name: "Pin to top" }).click();
  await expect(page.getByRole("button", { name: "Pin to top" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".hero-thumb-pin")).toHaveCount(1);
  await page.reload();
  await expect(page.locator(".hero-slide .hero-title")).toHaveText(other);
  await expect(page.getByRole("button", { name: "Pin to top" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".hero-kicker")).toHaveText("Pinned game");
  await expect(count(page)).not.toHaveText(`1 of ${n}`.replace("1", "0"));
  await page.getByRole("button", { name: "Pin to top" }).click();
  await expect(page.getByRole("button", { name: "Pin to top" })).toHaveAttribute("aria-pressed", "false");
  await page.reload();
  await expect(page.locator(".hero-slide .hero-title")).toHaveText(recent);
});

test("a slide has Edit, Details, Mark complete, and the achievements preview; slides carry data-game-id", async ({ page }) => {
  await open(page);
  const slide = page.locator(".hero-slide");
  await expect(slide).toHaveAttribute("data-game-id", /^\d+$/);
  await expect(slide.getByRole("button", { name: "Edit" })).toBeVisible();
  await expect(slide.getByRole("button", { name: "Details" })).toBeVisible();
  await expect(slide.getByRole("button", { name: "Mark complete" })).toBeVisible();
  await expect(slide.locator(".hero-stats")).toBeVisible();
  await expect(slide.getByTestId("targets-preview")).toBeVisible();
  await slide.getByRole("button", { name: "Edit" }).click();
  await expect(page.getByRole("dialog").or(page.locator("[id^=dwt-]").first()).first()).toBeVisible();
});

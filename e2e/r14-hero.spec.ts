/**
 * Now playing top section: one game big, the others listed under it; arrows, keyboard and a row's click move between
 * them, and the pin persists and becomes the default. Read-only on the dev data.
 */
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });

const slideTitle = (page: Page) => page.locator(".hero-slide .hero-title").innerText();
const count = (page: Page) => page.locator(".hero-count");
const total = async (page: Page) => Number((await count(page).innerText()).split(" of ")[1]);
const row = (page: Page, title: string) => page.getByRole("article", { name: title, exact: true });
const more = (page: Page) => page.locator(".hero").getByRole("button", { name: "More", exact: true });
const pinItem = (page: Page) => page.getByRole("menuitemcheckbox", { name: "Pin to top" });
const savedPin = async (page: Page) => ((await (await page.request.get("api/settings")).json()).playing.pinnedGameId ?? null) as number | null;

async function open(page: Page) {
  await page.goto("./");
  await page.evaluate(() => {
    localStorage.removeItem("gt.playing.pinned");
    localStorage.removeItem("gt.playing.kind");
    localStorage.setItem("gt.playing.view", "list");
    sessionStorage.setItem("gt-play-sort", "recent");
  });
  await page.goto("playing");
  await expect(page.locator("section.hero")).toBeVisible();
}

test("arrows and a click on a row switch the game on top without changing the pin", async ({ page }) => {
  await open(page);
  const n = await total(page);
  expect(n).toBeGreaterThan(1);
  await expect(count(page)).toHaveText(`1 of ${n}`);
  const first = await slideTitle(page);
  // Each game is shown once: the one on top is not in the list.
  await expect(page.locator(".pl-item")).toHaveCount(n - 1);
  await expect(row(page, first)).toHaveCount(0);
  await page.getByRole("button", { name: "Next game" }).click();
  await expect(count(page)).toHaveText(`2 of ${n}`);
  expect(await slideTitle(page)).not.toBe(first);
  await expect(row(page, first)).toHaveCount(1);
  await page.getByRole("button", { name: "Previous game" }).click();
  expect(await slideTitle(page)).toBe(first);
  await page.getByRole("button", { name: "Previous game" }).click();
  await expect(count(page)).toHaveText(`${n} of ${n}`);
  const last = await slideTitle(page);
  await row(page, first).locator(".pl-head").click();
  await expect(count(page)).toHaveText(`1 of ${n}`);
  expect(await slideTitle(page)).toBe(first);
  await expect(page.locator(".hero-title button")).toBeFocused();
  await row(page, last).locator(".pl-head").press("Enter");
  expect(await slideTitle(page)).toBe(last);
  await expect(page.locator(".hero-title button")).toBeFocused();
  expect(await page.evaluate(() => localStorage.getItem("gt.playing.pinned"))).toBeNull();
  expect(await savedPin(page)).toBeNull();
  await page.reload();
  await expect(count(page)).toHaveText(`1 of ${n}`);
});

test("Left and Right arrow keys move between games when the top section has focus", async ({ page }) => {
  await open(page);
  const n = await total(page);
  await page.locator("section.hero").focus();
  await page.keyboard.press("ArrowRight");
  await expect(count(page)).toHaveText(`2 of ${n}`);
  await page.keyboard.press("ArrowLeft");
  await expect(count(page)).toHaveText(`1 of ${n}`);
});

test("a pinned game persists over reload, becomes the default, and unpinning restores the most recent", async ({ page }) => {
  await open(page);
  const recent = await slideTitle(page);
  await page.getByRole("button", { name: "Next game" }).click();
  const other = await slideTitle(page);
  await more(page).click();
  await pinItem(page).click();
  await expect(page.locator(".hero-kicker")).toHaveText("Pinned game");
  await expect.poll(() => savedPin(page)).not.toBeNull();
  await expect(more(page)).toBeFocused();
  await more(page).click();
  await expect(pinItem(page)).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  // Moved down into the list, the pinned game says so.
  await page.getByRole("button", { name: "Next game" }).click();
  await expect(row(page, other).locator(".pl-title .pl-tag", { hasText: "Pinned" })).toBeVisible();
  await page.reload();
  await expect(page.locator(".hero-slide .hero-title")).toHaveText(other);
  await expect(page.locator(".hero-kicker")).toHaveText("Pinned game");
  await more(page).click();
  await expect(pinItem(page)).toHaveAttribute("aria-checked", "true");
  await pinItem(page).click();
  await expect(page.locator(".hero-kicker")).toHaveText("Continue playing");
  await expect.poll(() => savedPin(page)).toBeNull();
  await page.reload();
  await expect(page.locator(".hero-slide .hero-title")).toHaveText(recent);
});

test("the top game has its buttons, More, and the achievements preview; slides carry data-game-id", async ({ page }) => {
  await open(page);
  const slide = page.locator(".hero-slide");
  await expect(slide).toHaveAttribute("data-game-id", /^\d+$/);
  for (const name of ["Log time", "Mark complete", "More"]) await expect(slide.getByRole("button", { name, exact: true })).toBeVisible();
  await expect(slide.locator(".hero-stats")).toBeVisible();
  await expect(slide.getByTestId("targets-preview")).toBeVisible();
  await more(page).click();
  const menu = page.getByRole("menu", { name: /^More for / });
  for (const name of ["Quick edit", "Edit", "Details", /^(Story finished…|Edit story time…)$/, "Shelve", "Drop", "Back to backlog"]) await expect(menu.getByRole("menuitem", { name, exact: true })).toBeVisible();
  await expect(menu.getByRole("menuitemcheckbox", { name: "Pin to top" })).toBeVisible();
  await menu.getByRole("menuitem", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("dialog").or(page.locator("[id^=dwt-]").first()).first()).toBeVisible();
});

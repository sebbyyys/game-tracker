/**
 * Round 5: Steam achievement icons. The achievements list and the icon route are mocked (the dev server has no Steam key),
 * so nothing is changed. Checks colour vs gray icons, the fallback without an icon, and that the page only talks to this app.
 * Needs AUTH_MODE=none, or E2E_PASSWORD.
 */
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });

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

const svg = (fill: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" rx="8" fill="${fill}"/><path d="M32 12l6 14 15 1-11 10 4 15-14-8-14 8 4-15-11-10 15-1z" fill="#fff" opacity=".85"/></svg>`;

async function mock(page: Page) {
  const icons: string[] = [];
  await page.route("**/api/achievements?*", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const res = await route.fetch();
    const list = (await res.json()) as { id: number; hasIcon?: boolean }[];
    list.forEach((a, i) => (a.hasIcon = i !== list.length - 1));
    await route.fulfill({ response: res, json: list });
  });
  await page.route("**/api/achievements", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const res = await route.fetch();
    const list = (await res.json()) as { id: number; hasIcon?: boolean }[];
    list.forEach((a, i) => (a.hasIcon = i !== list.length - 1));
    await route.fulfill({ response: res, json: list });
  });
  await page.route(/\/api\/games\/\d+(\?.*)?$/, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const res = await route.fetch();
    const body = await res.json();
    for (const a of body.achievements ?? []) a.hasIcon = true;
    await route.fulfill({ response: res, json: body });
  });
  await page.route("**/api/achievements/*/icon*", (route) => {
    const u = new URL(route.request().url());
    icons.push(u.pathname + u.search);
    return route.fulfill({ contentType: "image/svg+xml", body: svg(u.searchParams.get("gray") === "1" ? "#6b7280" : "#d4a017") });
  });
  return icons;
}

test("achievements page shows colour icons when unlocked and gray when locked, without leaving the app", async ({ page }) => {
  await signIn(page);
  const external: string[] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (!/^(127\.0\.0\.1|localhost)$/.test(u.hostname) && u.protocol.startsWith("http")) external.push(r.url());
  });
  const icons = await mock(page);
  await page.goto("achievements?tab=all");
  const rows = page.locator(".ach-row");
  await expect(rows.first()).toBeVisible();
  const withIcon = page.locator(".ach-row.has-ico");
  expect(await withIcon.count()).toBeGreaterThan(0);
  await expect(page.locator(".ach-row:not(.has-ico)").first()).toBeVisible(); // fallback row keeps the old look
  const img = withIcon.first().locator("img.ach-ico");
  await expect(img).toHaveAttribute("alt", "");
  await expect(img).toHaveAttribute("loading", "lazy");
  const box = await img.boundingBox();
  expect(box?.width).toBe(36);
  expect(box?.height).toBe(36);
  const unlocked = page.locator(".ach-row.on.has-ico img.ach-ico").first();
  const locked = page.locator(".ach-row.locked.has-ico img.ach-ico").first();
  await expect(unlocked).toHaveAttribute("src", /\/api\/achievements\/\d+\/icon$/);
  await expect(locked).toHaveAttribute("src", /\/api\/achievements\/\d+\/icon\?gray=1$/);
  await expect.poll(() => icons.length).toBeGreaterThan(0);
  expect(external).toEqual([]);
});

test("the drawer's achievements tab shows the icons too", async ({ page }) => {
  await signIn(page);
  await mock(page);
  await page.goto("achievements?tab=all");
  await page.locator(".ach-group .rowlink").first().click();
  await page.getByRole("tab", { name: "Achievements" }).click();
  await expect(page.locator(".dw-ach img.ach-ico").first()).toBeVisible();
});

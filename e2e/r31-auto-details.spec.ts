/** A default platform for new games (set in Settings, preselected in Add game), and the renamed Linux check. Phone size. */
import { expect, test, type Page } from "@playwright/test";

const HEADERS = { "x-gt-client": "1" };
const STAMP = Date.now() % 100_000;
let made: number[] = [];
let before: { platforms: string[]; defaultPlatform: string | null };

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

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

const put = async (page: Page, data: object) => expect((await page.request.put("api/settings", { headers: HEADERS, data })).ok()).toBeTruthy();
const settings = async (page: Page) => (await page.request.get("api/settings")).json();
const found = async (page: Page, title: string) => {
  const all: { id: number; title: string; platform: string | null }[] = await (await page.request.get("api/games", { params: { q: title } })).json();
  return all.find((g) => g.title === title);
};

/** Opens "+" → Add game → by hand, and types the title. */
async function addForm(page: Page, title: string) {
  await page.goto("./");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("menuitem", { name: "Add game" }).click();
  const sheet = page.locator(".ag-sheet");
  await sheet.getByRole("button", { name: "Enter details by hand" }).click();
  await sheet.locator("#df-title").fill(title);
  return sheet;
}

async function save(page: Page, title: string) {
  await page.locator(".ag-sheet").getByRole("button", { name: "Add game", exact: true }).click();
  await expect.poll(async () => !!(await found(page, title))).toBe(true);
  const g = (await found(page, title))!;
  made.push(g.id);
  return g;
}

test.beforeEach(async ({ page }) => {
  made = [];
  await signIn(page);
  before = await settings(page);
  await put(page, { platforms: before.platforms.includes("Linux") ? before.platforms : ["Linux", ...before.platforms], defaultPlatform: null });
});

test.afterEach(async ({ page }) => {
  await put(page, { platforms: before.platforms, defaultPlatform: before.defaultPlatform });
  for (const id of made) await page.request.delete(`api/games/${id}`, { headers: HEADERS });
});

test("star a platform in Settings, and new games start on it unless you choose another", async ({ page }) => {
  await page.goto("settings#platforms");
  const section = page.locator("section#platforms");
  const star = section.getByRole("button", { name: "Use Linux for new games" });
  await expect(star).toHaveAttribute("aria-pressed", "false");
  await star.click();
  await expect(star).toHaveAttribute("aria-pressed", "true");
  await expect(section).toContainText("New games get Linux.");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect.poll(async () => (await settings(page)).defaultPlatform).toBe("Linux");

  const first = `AAA r31 default ${STAMP}`;
  const sheet = await addForm(page, first);
  await expect(sheet.locator("#df-platform")).toHaveValue("Linux");
  expect((await save(page, first)).platform).toBe("Linux");

  const second = `AAA r31 override ${STAMP}`;
  await addForm(page, second);
  await sheet.locator("#df-platform").click();
  await page.getByRole("option", { name: "Windows", exact: true }).click();
  await expect(sheet.locator("#df-platform")).toHaveValue("Windows");
  expect((await save(page, second)).platform).toBe("Windows");

  const third = `AAA r31 cleared ${STAMP}`;
  await addForm(page, third);
  await sheet.locator("#df-platform").fill("");
  await sheet.locator("#df-title").click();
  expect((await save(page, third)).platform).toBeNull();
});

test("the game sheet's compatibility button says what it checks", async ({ page }) => {
  const title = `AAA r31 steam ${STAMP}`;
  const res = await page.request.post("api/games", { headers: HEADERS, data: { title, steamAppId: 999_999_000 + (STAMP % 999) } });
  expect(res.ok()).toBeTruthy();
  const id = (await res.json()).result.id as number;
  made.push(id);
  await page.goto(`backlog?game=${id}`);
  await expect(page.getByRole("button", { name: "Check Linux again" })).toHaveCount(1);
});

/**
 * The extras against a live instance: tags, pick for tonight, activity log, Wrapped, PWA. Cleans up what it creates.
 * Needs AUTH_MODE=none, or E2E_PASSWORD.
 */
import { expect, test, type Page } from "@playwright/test";
import { openSettings } from "./settings-helpers.ts";

const WRITE = { "content-type": "application/json", "x-gt-client": "e2e" };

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

function collectErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text());
  });
  return errors;
}

test("tags: add in the drawer, rename in Settings, show in backlog", async ({ page }) => {
  const errors = collectErrors(page);
  await signIn(page);
  const stamp = Date.now();
  const title = `Zz e2e tags ${stamp}`;
  const tag = `e2e${stamp}`;
  const renamed = `${tag}x`;
  const id = (await (await page.request.post("api/games", { headers: WRITE, data: { title } })).json()).result.id as number;
  try {
    await page.goto(`backlog?game=${id}`);
    const drawer = page.getByRole("dialog", { name: title });
    await drawer.getByRole("tab", { name: "Edit" }).click();
    const input = drawer.getByLabel("Tags", { exact: true });
    await input.fill(tag);
    await input.press("Enter");
    await expect(drawer.getByRole("list", { name: "Tags on this game" }).getByText(tag)).toBeVisible();
    await expect.poll(async () => (await (await page.request.get(`api/games/${id}`)).json()).game.tags).toEqual([tag]);
    await page.keyboard.press("Escape");

    await openSettings(page, "tags");
    await page.getByRole("button", { name: `Rename tag ${tag}` }).click();
    await page.getByLabel(`New name for tag ${tag}`).fill(renamed);
    await page.getByRole("button", { name: "Save name" }).click();
    await expect(page.getByRole("button", { name: `Rename tag ${renamed}` })).toBeVisible();

    await page.getByRole("link", { name: "Show in backlog" }).first().click();
    await expect(page).toHaveURL(/\/backlog$/); // the ?tag= is applied, then tidied away
    const rows = page.locator(".bl-table tbody tr");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(title);
    expect(errors).toEqual([]);
  } finally {
    await page.request.delete(`api/games/${id}`, { headers: WRITE });
  }
});

test("pick for tonight: ?pick=1 opens suggestions with reasons", async ({ page }) => {
  const errors = collectErrors(page);
  await signIn(page);
  await page.goto("./?pick=1");
  const dialog = page.getByRole("dialog", { name: "Pick for tonight" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "1h", exact: true }).click();
  const picks = await (await page.request.get("api/pick?minutes=60")).json();
  if (picks.length === 0) {
    await expect(dialog.getByText("Nothing to suggest yet.")).toBeVisible();
  } else {
    await expect(dialog.getByText(picks[0].title, { exact: true }).first()).toBeVisible();
    await expect(dialog.getByText(picks[0].reasons[0]).first()).toBeVisible();
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page).not.toHaveURL(/pick=1/);
  expect(errors).toEqual([]);
});

test("activity log: search filters the list and the CSV link carries the filter", async ({ page }) => {
  const errors = collectErrors(page);
  await signIn(page);
  const title = `Zz e2e activity ${Date.now()}`;
  const id = (await (await page.request.post("api/games", { headers: WRITE, data: { title } })).json()).result.id as number;
  try {
    await page.goto("activity");
    await expect(page.getByRole("heading", { name: "Activity log", level: 1 })).toBeVisible();
    await page.getByRole("searchbox", { name: "Search" }).fill(title);
    await expect(page.getByText(`Added ${title}`).first()).toBeVisible();
    const link = page.getByRole("link", { name: "Download CSV" });
    // The search is debounced; the link follows once it applies.
    await expect.poll(async () => decodeURIComponent(((await link.getAttribute("href")) ?? "").replace(/\+/g, " "))).toContain(title);
    const href = await link.getAttribute("href");
    expect(href).toContain("export.csv");
    const csv = await (await page.request.get(href!.replace(/^\//, ""))).text();
    expect(csv.split("\r\n")[0]).toBe("id,time,time_utc,action,summary,source,undone");
    expect(csv).toContain(title);
    expect(errors).toEqual([]);
  } finally {
    await page.request.delete(`api/games/${id}`, { headers: WRITE });
  }
});

test("wrapped: the year page loads and switches years", async ({ page }) => {
  const errors = collectErrors(page);
  await signIn(page);
  const { current } = await (await page.request.get("api/wrapped")).json();
  await page.goto("wrapped");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(String(current));
  await page.goto("wrapped?year=1999");
  await expect(page.getByText(/Nothing in 1999 yet/)).toBeVisible();
  expect(errors).toEqual([]);
});

test("pwa: manifest and icons are served", async ({ page }) => {
  await signIn(page);
  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  const res = await page.request.get(href!);
  expect(res.ok()).toBe(true);
  const manifest = await res.json();
  expect(manifest.display).toBe("standalone");
  for (const icon of manifest.icons) expect((await page.request.get(icon.src)).ok(), icon.src).toBe(true);
});

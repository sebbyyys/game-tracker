/**
 * Table / Gallery views on Backlog and Completed: switching, one shared sort, persistence, the wishlist marker.
 * Read-only: nothing is created or changed, only the view choice in localStorage.
 */
import { expect, test, type Page } from "@playwright/test";
import { openFilters, openView } from "./backlog-helpers.ts";
import { pickOption } from "./select-helpers.ts";

const collator = new Intl.Collator("en-GB", { numeric: true });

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

/** Open a page with a known starting view. */
async function open(page: Page, path: string, view: "table" | "gallery" = "table") {
  await signIn(page);
  await page.evaluate(([k, v]) => localStorage.setItem(k!, v!), [`gt.${path}.view`, view]);
  await page.goto(path);
}

const cardTitles = (page: Page, n = 8) => page.locator(".gl-card .gl-t .t").evaluateAll((els, n) => els.slice(0, n).map((e) => e.textContent ?? ""), n);
const sortedCopy = (xs: string[]) => [...xs].sort((a, b) => collator.compare(a.toLowerCase(), b.toLowerCase()));

test("backlog: gallery view, sort in both views, persists across reload", async ({ page }) => {
  await open(page, "backlog");
  // The view switch and "Sort by" are in the View menu.
  const menu = await openView(page);
  const group = menu.getByRole("group", { name: "View" });
  await expect(group.getByRole("button", { name: "Table view" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("table")).toBeVisible();

  await group.getByRole("button", { name: "Gallery view" }).click();
  await expect(group.getByRole("button", { name: "Gallery view" })).toHaveAttribute("aria-pressed", "true");
  const list = page.getByRole("list", { name: "Backlog table" });
  await expect(list).toBeVisible();
  await expect(page.locator(".gl-card").first()).toBeVisible();

  // Sort by title in the gallery.
  await pickOption(page, page.getByRole("combobox", { name: "Sort by" }), "Title");
  await expect.poll(async () => { const t = await cardTitles(page); return JSON.stringify(t) === JSON.stringify(sortedCopy(t)); }).toBe(true);
  const asc = await cardTitles(page);
  await page.getByRole("button", { name: "Sorted ascending, switch to descending" }).click();
  await expect.poll(async () => (await cardTitles(page))[0]).not.toBe(asc[0]);
  const desc = await cardTitles(page);
  expect(desc).toEqual(sortedCopy(desc).reverse());
  await page.getByRole("button", { name: "Sorted descending, switch to ascending" }).click();
  await expect.poll(async () => (await cardTitles(page))[0]).toBe(asc[0]);

  // The table headers show the same sort.
  await group.getByRole("button", { name: "Table view" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("columnheader", { name: /^Game/ })).toHaveAttribute("aria-sort", "ascending");
  const rowTitles = await page.locator(".bl-table tbody tr .ttl .t").evaluateAll((els) => els.slice(0, 8).map((e) => e.textContent ?? ""));
  expect(rowTitles).toEqual(asc);

  // Sorting from a header flows back to the gallery's control.
  await page.getByRole("columnheader", { name: /^Game/ }).getByRole("button", { name: /^Game/ }).click();
  await openView(page);
  await group.getByRole("button", { name: "Gallery view" }).click();
  await expect(page.getByRole("button", { name: "Sorted descending, switch to ascending" })).toBeVisible();
  await expect.poll(async () => (await cardTitles(page))[0]).toBe(desc[0]);

  // The choice survives a reload.
  await page.reload();
  await openView(page);
  await expect(group.getByRole("button", { name: "Gallery view" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".gl-card").first()).toBeVisible();
});

test("backlog: keyboard in the gallery and shared selection", async ({ page }) => {
  await open(page, "backlog", "gallery");
  const cards = page.locator(".gl-open");
  await cards.first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(cards.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page).not.toHaveURL(/game=/);
  await expect(page.locator(".gl-open:focus")).not.toHaveAttribute("data-index", "1");
  await page.keyboard.press("Space");
  await expect(page.locator(".gl-card.is-sel")).toHaveCount(1);
  await expect(page).not.toHaveURL(/game=/);
  await page.keyboard.press("Space");
  await expect(page.locator(".gl-card.is-sel")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/[?&]game=\d+/);
  await page.keyboard.press("Escape");
});

test("backlog: wishlist games carry their own marker in table and gallery", async ({ page }) => {
  await signIn(page);
  const headers = { "content-type": "application/json", "x-gt-client": "e2e" };
  const stamp = `Zz e2e mark ${Date.now()}`;
  const made: number[] = [];
  try {
    for (const owned of [true, false]) {
      const res = await page.request.post("api/games", { headers, data: { title: `${stamp} ${owned ? "owned" : "wished"}`, owned } });
      expect(res.ok()).toBeTruthy();
      made.push(((await res.json()) as { result: { id: number } }).result.id);
    }
    await open(page, "backlog");
    await page.getByRole("searchbox", { name: "Search backlog titles" }).fill(stamp);
    const rows = page.locator(".bl-table tbody tr[data-id]");
    // Owned by default; "All" (in Filters) brings in the wishlist one, with its marker.
    await expect(rows).toHaveCount(1);
    await expect(page.locator(".bl-table tbody .wishchip")).toHaveCount(0);
    await (await openFilters(page)).getByRole("button", { name: /^All/ }).first().click();
    await expect(rows).toHaveCount(2);
    await expect(page.locator(".bl-table tbody tr.wish .wishchip")).toHaveCount(1);
    await expect(page.locator(".bl-table tbody tr:not(.wish) .wishchip")).toHaveCount(0);

    await (await openView(page)).getByRole("button", { name: "Gallery view" }).click();
    await expect(page.locator(".gl-card")).toHaveCount(2);
    await expect(page.locator(".gl-card.wish .wishchip")).toHaveCount(1);
    await expect(page.locator(".gl-card:not(.wish) .wishchip")).toHaveCount(0);
  } finally {
    for (const id of made) await page.request.delete(`api/games/${id}`, { headers });
  }
});

test("completed: gallery view shows art cards and shares the sort", async ({ page }) => {
  await open(page, "completed");
  await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Gallery view" }).click();
  await expect(page.getByRole("list", { name: "Completed games" })).toBeVisible();
  const cards = page.locator(".gl-card");
  await expect(cards.first()).toBeVisible();
  expect(await cards.count()).toBeGreaterThan(1);
  await expect(cards.first().locator(".gart")).toBeVisible();
  await pickOption(page, page.getByRole("combobox", { name: "Sort by" }), "Title");
  await expect.poll(async () => { const t = await cardTitles(page); return JSON.stringify(t) === JSON.stringify(sortedCopy(t)); }).toBe(true);
  await page.reload();
  await expect(page.locator(".gl-card").first()).toBeVisible();
  await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Table view" }).click();
  await expect(page.getByRole("table")).toBeVisible();
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("backlog gallery is two columns", async ({ page }) => {
    await open(page, "backlog", "gallery");
    const cards = page.locator(".gl-card");
    await expect(cards.first()).toBeVisible();
    const a = await cards.nth(0).boundingBox();
    const b = await cards.nth(1).boundingBox();
    const c = await cards.nth(2).boundingBox();
    expect(Math.abs(a!.y - b!.y)).toBeLessThan(2);
    expect(c!.y).toBeGreaterThan(a!.y + 50);
    await (await openView(page)).getByRole("group", { name: "View" }).getByRole("button", { name: "Table view" }).click();
    await expect(page.locator(".cr").first()).toBeVisible();
  });
});

/**
 * Round 65, the simpler Backlog: one bar (search, Filters, View, saved views), one "Next" order with its reason under the
 * title, Priority changed from the row, everything about the view in one menu, and the table high on the screen.
 * Makes its own "Zz e2e" games and removes them.
 */
import { expect, test, type Page } from "@playwright/test";
import { openFilters, openView, startSelecting } from "./backlog-helpers.ts";

const H = { "content-type": "application/json", "x-gt-client": "e2e" };
const NAME = `Zz e2e r65 ${Date.now() % 1_000_000}`;
let made: number[] = [];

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

async function add(page: Page, name: string, data: object = {}) {
  const res = await page.request.post("api/games", { headers: H, data: { title: `${NAME} ${name}`, owned: true, ...data } });
  expect(res.ok(), await res.text()).toBeTruthy();
  const id = ((await res.json()) as { result: { id: number } }).result.id;
  made.push(id);
  return id;
}

const rows = (page: Page) => page.locator("table.sheet tbody tr[data-id]");
const headers = (page: Page) => page.locator("table.sheet thead th").evaluateAll((els) => els.map((e) => (e.textContent ?? "").replace(/[↑↓]/g, "").trim()).filter(Boolean));
const names = async (page: Page) => (await rows(page).locator(".ttl .t").allInnerTexts()).map((t) => t.replace(`${NAME} `, ""));
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** The Backlog in one look, on this test's games only. */
async function open(page: Page, look = "classic") {
  await page.evaluate((l) => {
    localStorage.setItem("gt-style", l);
    localStorage.setItem("gt.backlog.shelf", "0");
    localStorage.setItem("gt.backlog.view", "table");
  }, look);
  await page.goto("backlog");
  await page.getByRole("searchbox", { name: "Search backlog titles" }).fill(NAME);
}

test.beforeEach(async ({ page }) => {
  await signIn(page);
});
test.afterEach(async ({ page }) => {
  for (const id of made.splice(0)) await page.request.delete(`api/games/${id}`, { headers: H });
});

test("the list is in Next order, says why under each title, and ongoing games come last without a number", async ({ page }) => {
  await add(page, "low", { priority: "Low", hltbMainMin: 3000 });
  await add(page, "high", { priority: "High", hltbMainMin: 480 });
  await add(page, "medium", { priority: "Medium", hltbMainMin: 900 });
  await add(page, "endless", { priority: "High", ongoing: true });
  await open(page);
  await expect(rows(page)).toHaveCount(4);
  expect(await names(page)).toEqual(["high", "medium", "low", "endless"]);
  const places = (await rows(page).locator("td:first-child").allInnerTexts()).map((t) => Number(t) || 0);
  expect(places.slice(0, 3)).toEqual([...places.slice(0, 3)].sort((a, b) => a - b));
  expect(places.slice(0, 3).every((n) => n > 0)).toBe(true);
  expect(places[3]).toBe(0);
  await expect(rows(page).first().locator(".bx-why")).toContainText(/High priority, short/);
  expect(await headers(page)).toEqual(["Next", "Game", "Platform", "Linux", "Main", "100%"]);

  // Priority changes from the row in one click, and the order follows.
  await rows(page).filter({ hasText: `${NAME} low` }).locator(".prio").click();
  await page.getByRole("menuitemradio", { name: /^High/ }).or(page.getByRole("menuitem", { name: /^High/ })).click();
  await expect(rows(page).filter({ hasText: `${NAME} low` }).locator(".bx-why")).toContainText("High priority");
});

test("columns: Pick and Pick score go off once for a chosen set, and can be put back", async ({ page }) => {
  await add(page, "one", { tags: ["zz-r65"], paidMinor: 999, paidCurrency: "EUR", hltbMainMin: 300, priority: "High" });
  await page.evaluate(() => {
    localStorage.setItem("gt.backlog.columns", JSON.stringify({ hidden: ["linux"], order: [] }));
    localStorage.removeItem("gt.backlog.columns.next");
  });
  await open(page);
  await expect(rows(page)).toHaveCount(1);
  const shown = await headers(page);
  expect(shown).not.toContain("Pick");
  expect(shown).not.toContain("Linux");

  await (await openView(page)).getByRole("button", { name: "Choose columns…" }).click();
  const menu = page.getByRole("menu", { name: "Choose columns" });
  await expect(menu.getByRole("checkbox", { name: "Next (always shown)" })).toBeDisabled();
  await expect(menu.getByRole("checkbox", { name: "Game (always shown)" })).toBeDisabled();
  for (const name of ["Released", "Priority", "What next score", "Length", "Paid", "Tags"]) await expect(menu.getByRole("checkbox", { name, exact: true })).toHaveCount(1);
  // Pick score is only listed while it says something the rank doesn't; when it is, it starts off.
  for (const box of await menu.getByRole("checkbox", { name: "Pick score", exact: true }).all()) await expect(box).not.toBeChecked();
  await menu.getByRole("checkbox", { name: "Pick", exact: true }).check();
  await menu.getByRole("checkbox", { name: "Priority", exact: true }).check();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "View", exact: true })).toBeFocused();
  await page.reload();
  await page.getByRole("searchbox", { name: "Search backlog titles" }).fill(NAME);
  await expect.poll(() => headers(page)).toContain("Pick");
  // With the Priority column on, the line under the title doesn't say it twice.
  await expect(rows(page).first().locator(".why-pri")).toBeHidden();
});

test("filters: one panel in a fixed order, a count on the button, chips to remove, and Esc goes back to the button", async ({ page }) => {
  await add(page, "pc", { platform: "PC", priority: "High", tags: ["zz-r65"] });
  await add(page, "switch", { platform: "Nintendo Switch" });
  await add(page, "wish", { owned: false });
  await open(page);
  const button = page.getByRole("button", { name: /^Filters/ });
  const panel = await openFilters(page);
  await expect(button).toHaveAttribute("aria-expanded", "true");
  const groups = await panel.locator("[role=group], fieldset").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? e.querySelector("legend")?.textContent ?? ""));
  expect(groups[0]).toBe("Show owned or wishlist games");
  expect(groups[1]).toBe("Show finishable or ongoing games");
  await expect(panel.getByRole("button", { name: /^Wishlist/ })).toHaveCount(0);
  for (const name of ["Priority", "Platform", "Length", "Type", "Linux"]) await expect(panel.getByRole("group", { name, exact: true })).toBeVisible();

  await panel.getByRole("button", { name: /^All/ }).first().click();
  await expect(rows(page)).toHaveCount(3);
  // The box itself is under the platform's mark: click the choice, as a person does.
  await panel.getByRole("group", { name: "Platform", exact: true }).locator("label", { hasText: "PC" }).click();
  await expect(panel.getByRole("group", { name: "Platform", exact: true }).getByRole("checkbox", { name: /PC/ })).toBeChecked();
  await expect(rows(page)).toHaveCount(1);
  await expect(button).toHaveText(/Filters \(2\)/);
  await panel.getByRole("group", { name: "Platform", exact: true }).getByRole("checkbox", { name: /PC/ }).focus();
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(button).toBeFocused();

  const chips = page.locator(".bx-chips");
  await chips.getByRole("button", { name: "Remove Games filter" }).click();
  await expect(rows(page)).toHaveCount(1);
  await chips.getByRole("button", { name: "Clear all" }).click();
  await expect(page.getByRole("searchbox", { name: "Search backlog titles" })).toHaveValue("");
  await expect(chips).toHaveCount(0);
});

test("View holds the layout, sort, columns, saved views, export and Select", async ({ page }) => {
  await add(page, "a", { hltbMainMin: 600 });
  await add(page, "b", { hltbMainMin: 120 });
  await open(page);
  const menu = await openView(page);
  for (const name of ["Table view", "Gallery view", "Comfortable rows", "Compact rows", "Choose columns…", "Save this view…", "Rename or delete views…", "Export CSV", "Select"]) await expect(menu.getByRole("button", { name, exact: true })).toBeVisible();
  await expect(menu.getByRole("combobox", { name: "Sort by" })).toContainText("Next");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole("button", { name: "View", exact: true })).toBeFocused();

  await expect(page.locator("tbody input[type=checkbox]")).toHaveCount(0);
  await startSelecting(page);
  await rows(page).first().getByRole("checkbox").check();
  await expect(page.getByRole("region", { name: "Edit selected rows" })).toContainText("1 selected");
  await page.getByRole("button", { name: "Done selecting" }).click();
  await expect(page.locator("tbody input[type=checkbox]")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Edit selected rows" })).toHaveCount(0);

  // The x key still selects without opening the menu, and P still starts the row's game.
  await page.getByRole("region", { name: /^Backlog table/ }).focus();
  await page.keyboard.press("j");
  await page.keyboard.press("x");
  await expect(page.getByRole("region", { name: "Edit selected rows" })).toContainText("1 selected");
  await page.keyboard.press("Escape");
  await page.keyboard.press("p");
  await expect(page.getByRole("dialog", { name: "Start playing" })).toBeVisible();
});

test("the forecast is one line under the title that opens the whole panel", async ({ page }) => {
  await add(page, "long", { hltbMainMin: 6000 });
  await open(page);
  const line = page.locator(".bx-fc");
  await expect(line).toHaveText(/^At your pace, /);
  await expect(page.getByRole("region", { name: "Backlog forecast" })).toHaveCount(0);
  await line.click();
  const panel = page.getByRole("region", { name: "Backlog forecast" });
  await expect(panel.getByRole("group", { name: "Try another pace" })).toBeVisible();
  await expect(panel.getByRole("heading", { name: "What fits this month" })).toBeVisible();
  await line.click();
  await expect(panel).toHaveCount(0);
});

for (const look of ["classic", "midnight", "lamplight", "handheld"]) {
  test(`${look}: the first row starts well above half height, on a computer and a phone`, async ({ page }) => {
    await add(page, "first", { priority: "High", platform: "PC" });
    await add(page, "second");
    for (const [width, height, row] of [[1280, 800, "table.sheet tbody tr[data-id]"], [390, 844, "li.cr[data-game-id]"]] as const) {
      await page.setViewportSize({ width, height });
      await open(page, look);
      // The whole list, as it opens: no search.
      await page.goto("backlog");
      const first = page.locator(row).first();
      await expect(first).toBeVisible();
      await page.evaluate(() => window.scrollTo(0, 0));
      expect((await first.boundingBox())!.y, `${look} ${width}px`).toBeLessThan(height / 2);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    }
    // On a phone: the sheets, and buttons big enough for a finger.
    for (const button of [page.getByRole("button", { name: /^Filters/ }), page.getByRole("button", { name: "View", exact: true })]) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
    await expect(await openFilters(page)).toHaveRole("dialog");
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await page.keyboard.press("Escape");
    await openView(page);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
}

/** Backlog: the Next order and its score column, saved views as chips (stored in settings), mood tags in Pick for tonight. Cleans up after itself. */
import { expect, test, type Page } from "@playwright/test";
import { openFilters, openView } from "./backlog-helpers.ts";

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

test("the Next order and the What next score column", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await signIn(page);
  // Five made-up games, so there are always places to check.
  const made: number[] = [];
  try {
    for (let n = 1; n <= 5; n++) {
      const res = await page.request.post("api/games", { headers: WRITE, data: { title: `Zz e2e next ${n} ${Date.now()}`, owned: true, priority: "High" } });
      expect(res.ok()).toBeTruthy();
      made.push(((await res.json()) as { result: { id: number } }).result.id);
    }
    await page.goto("backlog");
    const rows = page.locator("tbody tr[data-id]");
    // "Next" is the first column: the places count from 1.
    for (let i = 0; i < 5; i++) await expect(rows.nth(i).locator("td").first()).toHaveText(String(i + 1));
    await expect(rows.first().locator(".bx-why")).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("next.png") });
    const first = (await rows.first().locator(".t").textContent())!;

    // The score behind the order can still be shown, and sorting by it gives the same first game.
    await (await openView(page)).getByRole("button", { name: "Choose columns…" }).click();
    await page.getByRole("menu", { name: "Choose columns" }).getByRole("checkbox", { name: "What next score" }).check();
    await page.keyboard.press("Escape");
    const head = page.getByRole("columnheader", { name: /What next score/ });
    await head.getByRole("button", { name: /What next score/ }).click();
    await expect(head).toHaveAttribute("aria-sort", "descending");
    await expect(rows.first().locator(".t")).toHaveText(first);

    await rows.first().getByRole("button", { name: /^Start playing / }).click();
    await expect(page.getByRole("dialog", { name: "Start playing" })).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  } finally {
    for (const id of made) await page.request.delete(`api/games/${id}`, { headers: WRITE });
  }
});

test("saved views: starter views, save, apply, delete", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await signIn(page);
  await page.goto("backlog");
  const chips = page.getByRole("group", { name: "Saved views" });
  try {
    await expect(chips.getByRole("button", { name: "Short and owned", exact: true })).toBeVisible();
    await expect(chips.getByRole("button", { name: "Switch only", exact: true })).toBeVisible();
    await expect(chips.getByRole("button", { name: "Under 10h", exact: true })).toBeVisible();

    await (await openFilters(page)).getByRole("button", { name: /^All\s*\d/ }).first().click();
    await (await openView(page)).getByRole("button", { name: "Save this view…" }).click();
    await page.getByLabel("Name").fill("e2e all view");
    await page.getByRole("button", { name: "Save view" }).click();
    await expect(chips.getByRole("button", { name: "e2e all view", exact: true })).toBeVisible();
    await expect.poll(async () => (await (await page.request.get("api/settings")).json()).backlog.views?.length).toBe(4);

    const scope = (await openFilters(page)).getByRole("group", { name: "Show owned or wishlist games" });
    await scope.getByRole("button", { name: /^Owned/ }).click();
    await chips.getByRole("button", { name: "e2e all view", exact: true }).click();
    await expect(scope.getByRole("button", { name: /^All/ })).toHaveAttribute("aria-pressed", "true");

    await page.reload();
    await expect(chips.getByRole("button", { name: "e2e all view", exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("chips.png") });

    for (const name of ["e2e all view", "Switch only"]) {
      await (await openView(page)).getByRole("button", { name: "Rename or delete views…" }).click();
      await page.getByRole("button", { name: `Delete view ${name}` }).click();
      await expect(chips.getByRole("button", { name, exact: true })).toHaveCount(0);
    }
    await expect.poll(async () => (await (await page.request.get("api/settings")).json()).backlog.views?.length).toBe(2);
  } finally {
    await page.request.put("api/settings", { headers: WRITE, data: { backlog: { views: null } } });
  }
});

test("Pick for tonight with a mood", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await signIn(page);
  const title = `Zz e2e mood ${Date.now()}`;
  const id = (await (await page.request.post("api/games", { headers: WRITE, data: { title, owned: true, priority: "High", tags: ["chill"] } })).json()).result.id as number;
  try {
    await page.goto("./?pick=1");
    const dialog = page.getByRole("dialog", { name: "Pick for tonight" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "No limit" }).click();
    await dialog.getByRole("button", { name: "Start new" }).click();
    const mood = dialog.getByRole("group", { name: "Mood" });
    await expect(mood.getByRole("button", { name: /^Story/ })).toBeDisabled();
    await mood.getByRole("button", { name: /^Chill/ }).click();
    await expect(mood.getByRole("button", { name: /^Chill/ })).toHaveAttribute("aria-pressed", "true");
    await expect(dialog.getByRole("list").getByText(title)).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("mood.png") });
    await mood.getByRole("button", { name: /^Chill/ }).click();
    await expect(mood.getByRole("button", { name: /^Chill/ })).toHaveAttribute("aria-pressed", "false");
  } finally {
    await page.request.delete(`api/games/${id}`, { headers: WRITE });
  }
});

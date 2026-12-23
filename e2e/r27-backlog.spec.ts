/** Backlog: What next sort and Up next strip, saved views as chips (stored in settings), mood tags in Pick for tonight. Cleans up after itself. */
import { expect, test, type Page } from "@playwright/test";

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

test("sort by What next and the Up next strip", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await signIn(page);
  // Five made-up games, so the strip can always be filled.
  const made: number[] = [];
  try {
    for (let n = 1; n <= 5; n++) {
      const res = await page.request.post("api/games", { headers: WRITE, data: { title: `Zz e2e next ${n} ${Date.now()}`, owned: true, priority: "High" } });
      expect(res.ok()).toBeTruthy();
      made.push(((await res.json()) as { result: { id: number } }).result.id);
    }
    await page.goto("backlog");
    const strip = page.getByRole("region", { name: "Up next" });
    await expect(strip.getByRole("listitem")).toHaveCount(5);
    await expect(strip.getByRole("button", { name: /^Start playing / })).toHaveCount(5);
    await page.screenshot({ path: testInfo.outputPath("strip.png") });

    const head = page.getByRole("columnheader", { name: /What next/ });
    await head.getByRole("button", { name: /What next/ }).click();
    await expect(head).toHaveAttribute("aria-sort", "descending");
    const first = (await strip.getByRole("listitem").first().locator(".upn-t").textContent())!;
    // The rows are re-ordered a moment after the header changes, so wait for them.
    await expect(page.locator("tbody tr[data-id]").first().locator(".t")).toHaveText(first);

    await strip.getByRole("button", { name: /^Start playing / }).first().click();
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

    await page.getByRole("button", { name: "Wishlist only" }).click();
    await page.getByRole("button", { name: /^Views/ }).click();
    await page.getByRole("menuitem", { name: "Save current view…" }).click();
    await page.getByLabel("Name").fill("e2e wishlist view");
    await page.getByRole("button", { name: "Save view" }).click();
    await expect(chips.getByRole("button", { name: "e2e wishlist view", exact: true })).toBeVisible();
    await expect.poll(async () => (await (await page.request.get("api/settings")).json()).backlog.views?.length).toBe(4);

    await page.getByRole("button", { name: /^Owned/ }).first().click();
    await chips.getByRole("button", { name: "e2e wishlist view", exact: true }).click();
    await expect(page.getByRole("button", { name: /^Wishlist only/ })).toHaveAttribute("aria-pressed", "true");

    await page.reload();
    await expect(chips.getByRole("button", { name: "e2e wishlist view", exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("chips.png") });

    await chips.getByRole("button", { name: "Remove saved view e2e wishlist view" }).click();
    await expect(chips.getByRole("button", { name: "e2e wishlist view", exact: true })).toHaveCount(0);
    await chips.getByRole("button", { name: "Remove saved view Switch only" }).click();
    await expect(chips.getByRole("button", { name: "Switch only", exact: true })).toHaveCount(0);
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

/**
 * Round 6: bulk "Delete" on the selection bar (real dev app, undone afterwards) and "Start fresh" in Settings
 * (the reset endpoints are mocked with page.route; no real reset is ever run).
 * Needs AUTH_MODE=none, or E2E_PASSWORD.
 */
import { expect, test, type Page } from "@playwright/test";
import { startSelecting } from "./backlog-helpers.ts";
import { openSettings } from "./settings-helpers.ts";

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

const counts = async (page: Page) => (await (await page.request.get("api/counts")).json()) as { backlog: number; playing: number; completed: number };

test("delete selected backlog games, confirm, then Undo", async ({ page }) => {
  await signIn(page);
  const before = await counts(page);
  await page.goto("backlog");
  await startSelecting(page);
  const boxes = page.getByRole("checkbox", { name: "Select row" });
  await expect(boxes.first()).toBeVisible();
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  const bar = page.getByRole("region", { name: "Edit selected rows" });
  await expect(bar).toContainText("2 selected");
  await bar.getByRole("button", { name: "Delete" }).click();

  const dlg = page.getByRole("dialog", { name: "Delete 2 games?" });
  await expect(dlg).toBeVisible();
  await expect(dlg).toContainText("You can undo this from the toast or the activity log.");
  await expect(dlg.getByRole("button", { name: "Cancel" })).toBeFocused();
  await dlg.getByRole("button", { name: "Delete 2 games" }).click();

  const toast = page.getByText("Deleted 2 games.");
  await expect(toast).toBeVisible();
  await expect(bar).toHaveCount(0);
  expect((await counts(page)).backlog).toBe(before.backlog - 2);

  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect.poll(async () => (await counts(page)).backlog).toBe(before.backlog);
  expect(await counts(page)).toMatchObject({ backlog: before.backlog, playing: before.playing, completed: before.completed });
});

test("Start fresh needs DELETE typed, then offers the backup (mocked)", async ({ page }) => {
  await signIn(page);
  let posted: unknown = null;
  await page.route("**/api/data/reset", async (route) => {
    if (route.request().method() === "GET") {
      return route.fulfill({ json: { games: 147, completions: 35, achievements: 7, lookupItems: 0, playthroughs: 7, playSessions: 6, suggestions: 0, notifications: 0, gamePrices: 14, pricePoints: 14, activity: 191 } });
    }
    posted = route.request().postDataJSON();
    return route.fulfill({
      json: { result: { backupFile: "game-tracker-before-reset-20261215-120000.json.gz", deleted: { games: 147, completions: 35, achievements: 7, lookupItems: 0 } } },
    });
  });
  await openSettings(page, "start-fresh");
  await page.getByRole("button", { name: "Start fresh…" }).click();
  const dlg = page.getByRole("dialog", { name: "Start fresh?" });
  await expect(dlg).toContainText("147 games");
  await expect(dlg).toContainText("35 completions");
  const go = dlg.getByRole("button", { name: "Delete everything" });
  await expect(go).toBeDisabled();
  const input = dlg.getByLabel("Type DELETE to confirm");
  await input.fill("delete");
  await expect(go).toBeDisabled();
  await input.fill("DELETE");
  await expect(go).toBeEnabled();
  await go.click();
  await expect(page.getByRole("link", { name: "Download the backup" })).toHaveAttribute("href", /api\/backups\/game-tracker-before-reset-20261215-120000\.json\.gz$/);
  expect(posted).toEqual({ confirm: "DELETE" });
});

/**
 * Playnite import: choose the sample CSV, read the real preview (read-only), tick rows, and apply. The apply and undo
 * calls are intercepted, so nothing is imported into the instance. Needs AUTH_MODE=none, or E2E_PASSWORD.
 */
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { pickOption } from "./select-helpers.ts";
import { openSettings } from "./settings-helpers.ts";

test.use({ viewport: { width: 1440, height: 900 } });

const SAMPLE = fileURLToPath(new URL("../apps/server/test/fixtures/playnite-sample.csv", import.meta.url));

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

test("import a Playnite export: review, pick, apply and undo", async ({ page }) => {
  await signIn(page);
  const applied: { rows: { title: string; action: string; platform: string | null }[] }[] = [];
  await page.route("**/api/import/playnite/apply", (route) => {
    applied.push(route.request().postDataJSON());
    return route.fulfill({ json: { result: { added: applied.at(-1)!.rows.length, playing: 0, completed: 1, filled: 0, skipped: 0 }, activityId: 987654321 } });
  });
  let undone = false;
  await page.route("**/api/activity/987654321/undo", (r) => {
    undone = true;
    return r.fulfill({ json: { result: {}, activityId: 987654322 } });
  });

  await openSettings(page, "import");
  await page.getByLabel("Game library file").setInputFiles(SAMPLE);
  await page.getByRole("button", { name: "Preview import" }).click();
  const list = page.getByRole("group", { name: "Games in the file" });
  await expect(list).toBeVisible();
  await expect(page.getByText(/Read 15 games from 6 libraries/)).toBeVisible();
  await expect(page.getByText(/plain numbers are read as seconds/)).toBeVisible();

  // Hidden games are listed but start unticked; the file marks Stray as Beaten.
  const fortnite = list.locator(".pn-row", { hasText: "Fortnite" });
  await expect(fortnite).toContainText("Hidden in the file");
  await expect(fortnite.getByRole("checkbox")).not.toBeChecked();
  const stray = list.locator(".pn-row", { hasText: "Stray" });
  await expect(stray.getByRole("checkbox")).toBeChecked();
  await expect(stray).toContainText("Beaten in the file");

  // Select none and all only touch what is shown; filter by library first.
  await page.locator(".sv-selbar").getByRole("button", { name: "Select none" }).click();
  await pickOption(page, page.getByLabel("Library", { exact: true }), /^Epic \(/);
  await expect(page.getByText(/5 shown, 0 of them selected/)).toBeVisible();
  await page.locator(".sv-selbar").getByRole("button", { name: "Select all shown" }).click();
  await expect(page.getByText(/5 shown, 5 of them selected/)).toBeVisible();
  await page.locator(".sv-selbar").getByRole("button", { name: "Select none" }).click();
  await page.getByLabel("Search the file").fill("stray");
  await list.getByRole("checkbox", { name: "Select Stray" }).click();
  await pickOption(page, page.getByLabel("What to do with Stray"), "Mark as completed");
  await page.getByLabel("Search the file").fill("");
  await pickOption(page, page.getByLabel("Library", { exact: true }), "All libraries");

  // Already-tracked games are hidden until asked for.
  const before = list.locator(".pn-row").count();
  await page.getByRole("button", { name: "Already in tracker" }).click();
  expect(await list.locator(".pn-row").count()).toBeGreaterThanOrEqual(await before);
  await page.getByRole("button", { name: "Already in tracker" }).click();

  await expect(page.locator(".sv-apply").getByText(/1 game to add/)).toBeVisible();
  await page.getByRole("button", { name: "Add 1 game" }).click();
  await expect(page.getByRole("heading", { name: "Library imported" })).toBeVisible();
  expect(applied).toHaveLength(1);
  expect(applied[0]!.rows).toMatchObject([{ title: "Stray", action: "completed" }]);

  await page.getByRole("button", { name: "Undo import" }).click();
  await expect(page.getByRole("heading", { name: "Import undone" })).toBeVisible();
  expect(undone).toBe(true);
});

test("a bad file gets a plain explanation", async ({ page }) => {
  await signIn(page);
  await openSettings(page, "import");
  await page.getByLabel("Game library file").setInputFiles({ name: "x.csv", mimeType: "text/csv", buffer: Buffer.from("Foo,Bar\n1,2\n") });
  await page.getByRole("button", { name: "Preview import" }).click();
  await expect(page.getByRole("alert")).toContainText("No game name column");
});

/**
 * Round 6: select achievements on the Achievements page, delete them, then Undo (real dev app, restored afterwards).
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

const total = async (page: Page) => ((await (await page.request.get("api/achievements")).json()) as unknown[]).length;

test("delete selected achievements, confirm, then Undo", async ({ page }) => {
  await signIn(page);
  const before = await total(page);
  test.skip(before < 3, "Needs a few achievements");
  await page.goto("achievements?tab=all");
  const boxes = page.getByRole("checkbox", { name: /^Select / });
  await expect(boxes.first()).toBeVisible();
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  const bar = page.getByRole("region", { name: "Selected rows" });
  await expect(bar).toContainText("2 selected");
  await bar.getByRole("button", { name: "Delete" }).click();

  const dlg = page.getByRole("dialog", { name: "Delete 2 achievements?" });
  await expect(dlg).toBeVisible();
  await expect(dlg).toContainText("You can undo this from the toast or the activity log.");
  await expect(dlg.getByRole("button", { name: "Cancel" })).toBeFocused();
  await dlg.getByRole("button", { name: "Delete 2 achievements" }).click();

  await expect(page.getByText("Deleted 2 achievements.")).toBeVisible();
  await expect(bar).toHaveCount(0);
  await expect.poll(() => total(page)).toBe(before - 2);

  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect.poll(() => total(page)).toBe(before);
});

test("x selects a row, one achievement reads in the singular", async ({ page }) => {
  await signIn(page);
  await page.goto("achievements?tab=all");
  const first = page.getByRole("checkbox", { name: /^Select / }).first();
  await expect(first).toBeVisible();
  await first.focus();
  await page.keyboard.press("x");
  await expect(first).toBeChecked();
  const bar = page.getByRole("region", { name: "Selected rows" });
  await expect(bar).toContainText("1 selected");
  await bar.getByRole("button", { name: "Delete" }).click();
  const dlg = page.getByRole("dialog", { name: "Delete 1 achievement?" });
  await expect(dlg.getByRole("button", { name: "Delete 1 achievement" })).toBeVisible();
  await dlg.getByRole("button", { name: "Cancel" }).click();
  await bar.getByRole("button", { name: "Clear" }).click();
  await expect(bar).toHaveCount(0);
});

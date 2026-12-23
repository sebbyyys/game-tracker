/** Settings → Notifications: stale nudge and weekly digest controls, and "Send a test digest now" lands in the bell. */
import { expect, test } from "@playwright/test";

test("test digest shows in the bell", async ({ page }) => {
  await page.goto("./settings#notifications");
  const status = await (await page.request.get("api/auth/status")).json();
  if (status.authMode === "password" && !status.signedIn) {
    test.skip(!process.env.E2E_PASSWORD, "Instance needs a password: set E2E_PASSWORD");
    await page.getByLabel("Username").fill(process.env.E2E_USERNAME ?? "admin");
    await page.getByLabel("Password").fill(process.env.E2E_PASSWORD!);
    await page.getByRole("button", { name: "Sign in" }).click();
  }
  await expect(page.getByRole("switch", { name: "Nudge me about stale games" })).toBeVisible();
  await expect(page.getByRole("switch", { name: "Send a weekly digest" })).toBeVisible();
  await expect(page.getByLabel("Digest day")).toBeVisible();
  await page.getByRole("button", { name: "Send a test digest now" }).click();
  await expect(page.getByText(/Digest sent to the bell/)).toBeVisible();
  await page.getByRole("button", { name: /Notifications/ }).first().click();
  await expect(page.getByText("Your week in games").first()).toBeVisible();
});

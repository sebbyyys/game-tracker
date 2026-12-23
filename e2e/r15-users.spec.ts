/** Profile (Settings > Profile): display name and picture, shown in the sidebar and put back afterwards; the login page asks for a username. */
import { expect, test } from "@playwright/test";
import { openSettings } from "./settings-helpers.ts";

test.use({ viewport: { width: 1440, height: 900 } });
const H = { "x-gt-client": "e2e" };
// 1x1 PNG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

test("edit the display name and picture, then put them back", async ({ page }) => {
  const status = await (await page.request.get("api/auth/status")).json();
  test.skip(status.authMode !== "none", "Runs against AUTH_MODE=none");
  const before = (await (await page.request.get("api/profile")).json()) as { displayName: string; avatarUrl: string | null };
  try {
    await openSettings(page, "profile");
    await expect(page.getByRole("link", { name: /your profile/ })).toBeVisible();
    await page.getByLabel("Display name").fill("E2E Tester");
    await page.locator("#profile").getByRole("button", { name: "Update" }).first().click();
    await expect(page.getByRole("link", { name: "E2E Tester, your profile" })).toBeVisible();

    await page.locator('input[type="file"][aria-label="Choose a picture"]').setInputFiles({ name: "me.png", mimeType: "image/png", buffer: PNG });
    await expect(page.locator("#profile .avatar img")).toBeVisible();
    await expect(page.locator("#profile").getByRole("button", { name: "Remove", exact: true })).toBeVisible();
    const src = await page.locator("#profile .avatar img").getAttribute("src");
    expect((await page.request.get(src!)).status()).toBe(200);

    await page.locator("#profile").getByRole("button", { name: "Remove", exact: true }).click();
    await expect(page.locator("#profile .avatar img")).toHaveCount(0);
    // Password mode only: nothing about passwords here.
    await expect(page.getByRole("button", { name: "Change password" })).toHaveCount(0);

    // The activity log says who did it.
    const act = (await (await page.request.get("api/activity?limit=10")).json()) as { items: { action: string; by: string | null }[] };
    expect(act.items.some((i) => i.action === "profile.update" && i.by === "E2E Tester")).toBe(true);
  } finally {
    await page.request.patch("api/profile", { headers: H, data: { displayName: before.displayName } });
    await page.request.delete("api/profile/avatar", { headers: H });
  }
  expect(((await (await page.request.get("api/profile")).json()) as { displayName: string }).displayName).toBe(before.displayName);
});

test("the sign-in page asks for a username and a password", async ({ page }) => {
  await page.route("**/api/auth/status", (r) => r.fulfill({ json: { authMode: "password", signedIn: false, user: null, version: "test" } }));
  await page.goto("");
  const user = page.getByLabel("Username");
  await expect(user).toBeVisible();
  await expect(user).toHaveAttribute("autocomplete", "username");
  await expect(page.getByLabel("Password")).toHaveAttribute("autocomplete", "current-password");
  let body: unknown;
  await page.route("**/api/auth/login", (r) => {
    body = r.request().postDataJSON();
    return r.fulfill({ status: 401, json: { error: { code: "unauthorized", message: "Wrong username or password." } } });
  });
  await user.fill("Someone");
  await page.getByLabel("Password").fill("not-the-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toHaveText("Wrong username or password.");
  expect(body).toEqual({ username: "Someone", password: "not-the-password" });
});

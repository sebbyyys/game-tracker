/** Two-step sign-in: set up with a code worked out here from the shown key, sign out, sign in with a code, then turn it off again. */
import { createHmac } from "node:crypto";
import { expect, test } from "@playwright/test";
import { openSettings } from "./settings-helpers.ts";

test.use({ viewport: { width: 1440, height: 900 } });

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function totp(secret: string, stepOffset = 0): string {
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of secret.replace(/\s/g, "")) {
    value = (value << 5) | ALPHABET.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + stepOffset));
  const h = createHmac("sha1", Buffer.from(bytes)).update(msg).digest();
  const o = h[h.length - 1]! & 15;
  const n = ((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!;
  return String(n % 1_000_000).padStart(6, "0");
}

test("turn on two-step sign-in, sign in with a code, turn it off", async ({ page }) => {
  const password = process.env.E2E_PASSWORD;
  const username = process.env.E2E_USERNAME ?? "admin";
  const status = await (await page.request.get("api/auth/status")).json();
  test.skip(status.authMode !== "password" || !password, "Needs AUTH_MODE=password and E2E_PASSWORD");
  let enabled = false;
  try {
    await page.goto("");
    await page.locator("#un").fill(username);
    await page.locator("#pw").fill(password!);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.locator("#un")).toHaveCount(0);
    const profile = await openSettings(page, "profile");
    await profile.getByRole("button", { name: "Set up" }).click();
    await expect(profile.getByRole("img", { name: /QR code/ })).toBeVisible();
    const secret = (await profile.locator(".ts-secret code").innerText()).replace(/\s/g, "");
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);

    await profile.getByLabel("6-digit code").fill("000000");
    await profile.getByRole("button", { name: "Turn on" }).click();
    await expect(profile.getByRole("alert")).toContainText("isn't right");

    await profile.getByLabel("6-digit code").fill(totp(secret));
    await profile.getByRole("button", { name: "Turn on" }).click();
    enabled = true;
    const codes = await profile.getByRole("list", { name: "Recovery codes" }).locator("code").allInnerTexts();
    expect(codes).toHaveLength(10);
    await profile.getByRole("button", { name: "I've saved them" }).click();
    await expect(profile.getByText("On", { exact: true })).toBeVisible();

    // Sign out, and the password alone no longer gets in.
    await profile.getByRole("button", { name: "Sign out", exact: true }).click();
    await page.locator("#un").fill(username);
    await page.locator("#pw").fill(password!);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { name: "Two-step sign-in" })).toBeVisible();
    await page.getByLabel("Code", { exact: true }).fill("111111");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("alert")).toContainText("isn't right");
    await page.getByLabel("Code", { exact: true }).fill(totp(secret, 1));
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByLabel("Code", { exact: true })).toHaveCount(0);
    await openSettings(page, "profile");
    await expect(page.locator("#profile").getByText("On", { exact: true })).toBeVisible();

    // Turn off with the password and a recovery code (the app code for this step is already used).
    const ts = page.locator("#profile .ts");
    await ts.getByRole("button", { name: "Turn off" }).click();
    await ts.getByLabel("Current password").fill(password!);
    await ts.getByLabel("Code or recovery code").fill(codes[0]!);
    await ts.getByRole("button", { name: "Turn off" }).click();
    await expect(page.locator("#profile").getByRole("button", { name: "Set up" })).toBeVisible();
    enabled = false;
  } finally {
    if (enabled) console.warn("Two-step sign-in is still on for the test account; run reset-2fa.");
  }
});

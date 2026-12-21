/**
 * Single sign-on (runs only against an instance that has OIDC_* set; set E2E_OIDC=1 to enable).
 * Checks the sign-in page offers the SSO button and that it hands the browser to the identity provider.
 * The provider's own login screen isn't automated here.
 */
import { expect, test } from "@playwright/test";

test.skip(!process.env.E2E_OIDC, "Needs an instance with OIDC_ISSUER set (E2E_OIDC=1)");

test("sign-in page has the SSO button and it goes to the provider", async ({ page, request }) => {
  const status = await (await request.get("/api/auth/status")).json();
  test.skip(status.signedIn, "Already signed in");
  expect(status.oidc?.label).toBeTruthy();
  await page.goto("/");
  const button = page.getByRole("link", { name: status.oidc.label });
  await expect(button).toBeVisible();
  const issuerOrigin = process.env.E2E_OIDC_ISSUER ? new URL(process.env.E2E_OIDC_ISSUER).origin : null;
  await Promise.all([page.waitForURL((u) => u.origin !== new URL(page.url()).origin || u.pathname.includes("/api/auth/oidc"), { timeout: 15_000 }).catch(() => {}), button.click()]);
  if (issuerOrigin) expect(new URL(page.url()).origin).toBe(issuerOrigin);
  else expect(page.url()).not.toContain("/api/auth/oidc/login");
});

test("a refused sign-in shows the generic message", async ({ page, request }) => {
  const status = await (await request.get("/api/auth/status")).json();
  test.skip(status.signedIn, "Already signed in");
  await page.goto("/?sso=failed");
  await expect(page.getByText("Sign-in failed. Try again or use your password.")).toBeVisible();
});

/**
 * Round 5: the art report and "Set cover…" in the drawer's Details tab. The report and the custom-cover endpoints are
 * mocked with page.route, so nothing is fetched from outside and no game is changed.
 * Needs AUTH_MODE=none, or E2E_PASSWORD.
 */
import { expect, test, type Page } from "@playwright/test";

test.use({ viewport: { width: 1440, height: 900 } });

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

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

async function openArt(page: Page) {
  const games = (await (await page.request.get("api/games")).json()) as { id: number; title: string }[];
  const g = games[0]!;
  await page.goto(`backlog?game=${g.id}`);
  const drawer = page.getByRole("dialog", { name: g.title });
  await drawer.getByRole("tab", { name: "Edit" }).click();
  return { drawer, art: drawer.getByRole("group", { name: "Art" }), g };
}

test.describe("art report and custom cover", () => {
  test("says where the art came from", async ({ page }) => {
    await signIn(page);
    await page.route("**/api/games/*/art/report", (route) =>
      route.fulfill({ json: { report: { steam: "not on Steam", steamgriddb: "no key", igdb: "no key", wikipedia: "no picture", checkedAt: "2026-12-15T10:00:00Z" }, custom: false } }),
    );
    const { art } = await openArt(page);
    await expect(art.getByText("Where the art came from")).toBeVisible();
    await expect(art).toContainText("Wikipedia: no picture");
    await expect(art).toContainText("IGDB: no key");
    await expect(art.getByRole("button", { name: "Remove custom cover" })).toHaveCount(0);
  });

  test("Set cover: link or file, preview, save, and the error says what to do", async ({ page }) => {
    await signIn(page);
    let custom = false;
    const posts: string[] = [];
    await page.route("**/api/games/*/art/report", (route) => route.fulfill({ json: { report: null, custom } }));
    await page.route("**/api/games/*/art/custom*", async (route) => {
      const req = route.request();
      if (req.method() === "DELETE") {
        custom = false;
        const g = await (await page.request.get(req.url().replace(/\/art\/custom.*$/, ""))).json();
        return route.fulfill({ json: g.game });
      }
      posts.push(req.headers()["content-type"] ?? "");
      if ((req.postData() ?? "").includes("private")) return route.fulfill({ status: 400, json: { error: { code: "validation", message: "That link points at an address on this server's own network, which isn't allowed. Use a link to a public image." } } });
      custom = true;
      const g = await (await page.request.get(req.url().replace(/\/art\/custom.*$/, ""))).json();
      return route.fulfill({ json: g.game });
    });
    const { art, g } = await openArt(page);
    await art.getByRole("button", { name: "Set cover…" }).click();
    const dlg = page.getByRole("dialog", { name: "Set cover" });
    await expect(dlg.getByRole("button", { name: "Save cover" })).toBeDisabled();

    await dlg.getByLabel("Image link").fill("http://private.example/a.png");
    await dlg.getByRole("button", { name: "Save cover" }).click();
    await expect(dlg.getByRole("alert")).toContainText("Use a link to a public image");

    await dlg.getByLabel("Image link").fill("");
    await dlg.getByLabel("Or choose a file").setInputFiles({ name: "cover.png", mimeType: "image/png", buffer: PNG });
    await expect(dlg.getByRole("img", { name: new RegExp(`Preview of the new cover for ${g.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`) })).toBeVisible();
    await dlg.getByRole("button", { name: "Save cover" }).click();
    await expect(dlg).toBeHidden();
    expect(posts.at(-1)).toContain("multipart/form-data");

    await expect(art.getByText("Your own cover")).toBeVisible();
    await art.getByRole("button", { name: "Remove custom cover" }).click();
    await expect(art.getByRole("button", { name: "Remove custom cover" })).toHaveCount(0);
  });
});

/**
 * "Open a case" in Pick for tonight, against a live instance. Reduced motion makes the result immediate and
 * deterministic; nothing is changed. Needs AUTH_MODE=none, or E2E_PASSWORD.
 */
import { expect, test, type Page } from "@playwright/test";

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

interface Pool { totalWeight: number; games: { gameId: number; title: string; weight: number; owned: boolean }[] }

test.describe("open a case", () => {
  test.use({ reducedMotion: "reduce" });

  test("opens to a game from the pool, announces it and offers the actions", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await signIn(page);
    const pool = (await (await page.request.get("api/pick/pool")).json()) as Pool;
    expect(pool.games.length).toBeGreaterThan(0);
    expect(pool.totalWeight).toBe(pool.games.reduce((n, g) => n + g.weight, 0));
    expect(pool.games.every((g) => g.owned && g.weight >= 1)).toBe(true);

    await page.goto("./?pick=1");
    const dialog = page.getByRole("dialog", { name: "Pick for tonight" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "No limit" }).click();
    await dialog.getByRole("button", { name: "Open a case" }).click();
    await expect(dialog.getByText(`${pool.games.length} games in the case`)).toBeVisible();
    await expect(dialog.getByText(/Best odds are \d/)).toBeVisible();

    await dialog.getByRole("button", { name: "Open case" }).click();
    const result = dialog.getByRole("region", { name: "Result" });
    await expect(result).toBeVisible();
    const title = (await result.getByRole("heading", { level: 3 }).textContent()) ?? "";
    expect(pool.games.map((g) => g.title)).toContain(title);
    await expect(dialog.getByRole("status")).toContainText(`Opened ${title}.`);
    await expect(result.getByText(/\d.*% chance/)).toBeVisible();
    await expect(result.getByRole("button", { name: "Start playing" })).toBeVisible();
    await expect(result.getByRole("button", { name: "Open details" })).toBeVisible();
    await expect(result.getByRole("button", { name: "Open another" })).toBeVisible();

    // Open another: a fresh result from the same pool.
    await result.getByRole("button", { name: "Open another" }).click();
    await expect(dialog.getByRole("region", { name: "Result" }).getByRole("heading", { level: 3 })).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page).not.toHaveURL(/pick=1/);
    expect(errors).toEqual([]);
  });

  test("the wishlist toggle widens the case by the unowned games and still opens", async ({ page }) => {
    await signIn(page);
    const owned = (await (await page.request.get("api/pick/pool")).json()) as Pool;
    const all = (await (await page.request.get("api/pick/pool?wishlist=1")).json()) as Pool;
    const wished = all.games.filter((g) => !g.owned);
    expect(all.games.length).toBe(owned.games.length + wished.length);
    const label = (n: number) => `${n} ${n === 1 ? "game" : "games"} in the case`;
    await page.goto("./?pick=1");
    const dialog = page.getByRole("dialog", { name: "Pick for tonight" });
    await dialog.getByRole("button", { name: "No limit" }).click();
    await dialog.getByRole("button", { name: "Open a case" }).click();
    await expect(dialog.getByText(label(owned.games.length))).toBeVisible();
    await dialog.getByLabel("Include wishlist").check();
    await expect(dialog.getByText(label(all.games.length))).toBeVisible();
    await dialog.getByRole("button", { name: "Open case" }).click();
    const result = dialog.getByRole("region", { name: "Result" });
    const title = (await result.getByRole("heading", { level: 3 }).textContent()) ?? "";
    const won = all.games.find((g) => g.title === title);
    expect(won).toBeTruthy();
    // A wishlist win offers Mark as bought (not clicked: that would change data); an owned win offers Start playing.
    await expect(result.getByRole("button", { name: won!.owned ? "Start playing" : "Mark as bought" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  });
  test("the sound button toggles and the choice survives a reload", async ({ page }) => {
    await signIn(page);
    await page.addInitScript(() => {
      // No real audio in the test: a stub context that records nothing and never plays.
      const node = () => ({ connect: () => node(), disconnect() {}, gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} }, frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, start() {}, stop() {}, type: "" });
      (window as unknown as { AudioContext: unknown }).AudioContext = class { state = "running"; currentTime = 0; destination = {}; resume() { return Promise.resolve(); } createGain = node; createOscillator = node; };
    });
    await page.goto("./?pick=1");
    const dialog = page.getByRole("dialog", { name: "Pick for tonight" });
    await dialog.getByRole("button", { name: "No limit" }).click();
    await dialog.getByRole("button", { name: "Open a case" }).click();
    const mute = dialog.getByRole("button", { name: "Mute sounds" });
    await expect(mute).toHaveAttribute("aria-pressed", "false");
    await mute.click();
    const on = dialog.getByRole("button", { name: "Turn sounds on" });
    await expect(on).toHaveAttribute("aria-pressed", "true");
    expect(await page.evaluate(() => localStorage.getItem("gt.caseSound"))).toBe("off");
    await page.reload();
    await dialog.getByRole("button", { name: "No limit" }).click();
    await dialog.getByRole("button", { name: "Open a case" }).click();
    await expect(dialog.getByRole("button", { name: "Turn sounds on" })).toBeVisible();
    await dialog.getByRole("button", { name: "Turn sounds on" }).click();
    await expect(dialog.getByRole("button", { name: "Mute sounds" })).toHaveAttribute("aria-pressed", "false");
    await dialog.getByRole("button", { name: "Open case" }).click();
    await expect(dialog.getByRole("region", { name: "Result" })).toBeVisible();
  });
});

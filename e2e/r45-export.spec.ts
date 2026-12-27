/** Round 45: "Back up everything" (then "Export everything") in Settings, Backup: one ZIP with a CSV per section and the backup. Makes its own game. */
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const H = { "x-gt-client": "e2e" };
const TITLE = `Zz e2e export ${Date.now()}`;
let id = 0;

test.beforeAll(async ({ request }) => {
  const res = await request.post("api/games", { headers: H, data: { title: TITLE, notes: "one, two" } });
  expect(res.ok(), await res.text()).toBe(true);
  id = (await res.json()).result.id as number;
});

test.afterAll(async ({ request }) => {
  if (id) await request.delete(`api/games/${id}`, { headers: H });
});

/** The names listed in the ZIP's central directory (its end record says where that starts and how many there are). */
function namesIn(zip: Buffer): string[] {
  const end = zip.length - 22;
  expect(zip.readUInt32LE(end)).toBe(0x06054b50);
  const names: string[] = [];
  let at = zip.readUInt32LE(end + 16);
  for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
    const length = zip.readUInt16LE(at + 28);
    names.push(zip.toString("utf8", at + 46, at + 46 + length));
    at += 46 + length + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return names;
}

async function exportAndCheck(page: Page) {
  await page.goto("settings#backup");
  const button = page.locator("#backup").getByRole("link", { name: "Back up everything" });
  await expect(button).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
  expect(download.suggestedFilename()).toMatch(/^game-tracker-export-\d{4}-\d\d-\d\d\.zip$/);
  const day = download.suggestedFilename().slice(-14, -4);
  const zip = readFileSync(await download.path());
  expect(namesIn(zip)).toEqual([
    "README.txt",
    "games.csv",
    "runs.csv",
    "play-sessions.csv",
    "completions.csv",
    "achievements.csv",
    "wishlist.csv",
    "run-notes.csv",
    "lists.csv",
    `game-tracker-backup-${day}.json`,
  ]);
  // Entries are stored as they are, so the new game can be read straight from the bytes.
  expect(zip.includes(`,${TITLE},Backlog,`)).toBe(true);
  return button;
}

/** Set E2E_SHOTS to a folder to keep a picture of the section in Classic and one other look. */
async function shoot(page: Page, name: string) {
  const dir = process.env.E2E_SHOTS;
  if (!dir) return;
  for (const look of ["classic", "lamplight"]) {
    await page.evaluate((l) => localStorage.setItem("gt-style", l), look);
    await page.reload();
    const section = page.locator("#backup");
    await expect(section.getByRole("link", { name: "Back up everything" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-style", look);
    await page.screenshot({ path: `${dir}/export-${name}-${look}.png`, animations: "disabled" });
  }
}

test.describe("desktop", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("downloads the ZIP, and the search finds the button", async ({ page }) => {
    await exportAndCheck(page);
    await shoot(page, "desktop");
    await page.goto("settings");
    await page.getByRole("searchbox", { name: /search settings/i }).fill("export");
    await expect(page.getByRole("link", { name: /^Back up everything/ })).toBeVisible();
  });
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("downloads the ZIP from a button big enough to tap", async ({ page }) => {
    const button = await exportAndCheck(page);
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await button.scrollIntoViewIfNeeded();
    await shoot(page, "phone");
  });
});

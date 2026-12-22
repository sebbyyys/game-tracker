/** Selectable looks: switching, colours kept per look, "Where you left off" and the number-key game switcher. */
import { expect, test, type Page } from "@playwright/test";

const HEADERS = { "x-gt-client": "1" };
const STAMP = Date.now() % 100_000;
let made: number[] = [];
let pinnedBefore: number | null = null;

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

const post = async (page: Page, url: string, data: object) => {
  const res = await page.request.post(url, { headers: HEADERS, data });
  expect(res.ok(), `${url}: ${res.status()}`).toBeTruthy();
  return (await res.json()).result;
};
/** A game on the go with time logged today, so it sorts to the front of the switcher. */
async function onTheGo(page: Page, name: string) {
  const title = `AAA ${name} ${STAMP}`;
  const id = (await post(page, "api/games", { title })).id as number;
  made.push(id);
  const pt = (await post(page, `api/games/${id}/start`, { target: "Main" })).playthrough.id as number;
  await post(page, `api/playthroughs/${pt}/sessions`, { duration: 30 });
  return { id, title };
}

async function openIn(page: Page, style: string, path = "./") {
  await page.goto(path.includes("?") ? `${path}&style=${style}` : `${path}?style=${style}`);
  await expect(page.locator("html")).toHaveAttribute("data-style", style);
}

test.beforeEach(async ({ page }) => {
  await signIn(page);
  pinnedBefore = (await (await page.request.get("api/settings")).json()).playing.pinnedGameId;
});
test.afterEach(async ({ page }) => {
  for (const id of made.splice(0)) await page.request.delete(`api/games/${id}`, { headers: HEADERS });
  await page.request.put("api/settings", { headers: HEADERS, data: { playing: { pinnedGameId: pinnedBefore } } });
});

test("each look can be picked and is still there after a reload", async ({ page }) => {
  await page.goto("./settings");
  const group = page.getByRole("radiogroup", { name: "Style" });
  for (const [name, id] of [["Lamplight", "lamplight"], ["Handheld", "handheld"], ["Midnight", "midnight"], ["Classic", "classic"]] as const) {
    await group.getByRole("radio", { name }).check();
    await expect(page.locator("html")).toHaveAttribute("data-style", id);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-style", id);
    await expect(group.getByRole("radio", { name })).toBeChecked();
  }
});

test("each look keeps its own colours", async ({ page }) => {
  await page.goto("./settings");
  const group = page.getByRole("radiogroup", { name: "Style" });
  const pick = (name: string) => group.getByRole("radio", { name }).check();
  const inline = (v: string) => page.evaluate((n) => document.documentElement.style.getPropertyValue(n), v);
  const chosen = (set: string, name: string) => page.getByRole("group", { name: set }).getByRole("button", { name, exact: true });

  await pick("Handheld");
  await chosen("Shell colour", "Plum").click();
  await chosen("Button colour", "Sky").click();
  const shell = await inline("--shell");
  expect(shell).not.toBe("");

  await pick("Lamplight");
  expect(await inline("--shell")).toBe("");
  await chosen("Room colour", "My own colour").click();
  await chosen("Lamp colour", "Teal").click();
  await chosen("Room light", "Soft").click();
  await expect(page.locator("html")).toHaveAttribute("data-glow", "soft");

  await pick("Midnight");
  await expect(chosen("Accent colour", "Violet")).toHaveAttribute("aria-pressed", "true");
  await chosen("Accent colour", "Green").click();

  await pick("Classic");
  expect(await page.evaluate(() => document.documentElement.getAttribute("style") || "")).not.toMatch(/--(accent|btn|shell|bg)\b/);

  await pick("Handheld");
  await expect(chosen("Shell colour", "Plum")).toHaveAttribute("aria-pressed", "true");
  await expect(chosen("Button colour", "Sky")).toHaveAttribute("aria-pressed", "true");
  expect(await inline("--shell")).toBe(shell);
  await page.reload();
  expect(await inline("--shell")).toBe(shell); // boot.js paints it back

  await pick("Lamplight");
  await expect(chosen("Lamp colour", "Teal")).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Reset colours for this look" }).click();
  await expect(chosen("Room colour", "Colour follows the game")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("html")).toHaveAttribute("data-glow", "soft"); // the glow is not a colour

  await pick("Midnight");
  await expect(chosen("Accent colour", "Green")).toHaveAttribute("aria-pressed", "true");
});

for (const style of ["lamplight", "handheld"]) {
  test(`where you left off: edit the area and undo it (${style})`, async ({ page }) => {
    const g = await onTheGo(page, "Left off");
    await page.request.put("api/settings", { headers: HEADERS, data: { playing: { pinnedGameId: g.id } } });
    await openIn(page, style);
    const panel = page.getByRole("region", { name: "Where you left off" });
    await expect(panel.getByRole("button", { name: g.title })).toBeVisible();
    await expect(panel.getByText("Today, 0h 30m")).toBeVisible();
    await expect(panel.getByRole("button", { name: "Log time" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^\+(15m|30m|1h)$/ })).toHaveCount(0);

    const area = panel.getByLabel("Area");
    await area.fill("The long bridge");
    await area.press("Enter");
    await expect(page.getByText(`Updated the area for ${g.title}.`)).toBeVisible();
    await page.reload();
    await expect(area).toHaveValue("The long bridge");
    await area.fill("The tower");
    await area.press("Enter");
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(area).toHaveValue("The long bridge");

    // The timer is not on the panel; it is on the game's menu.
    await panel.getByRole("heading", { level: 2 }).click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Start timer" })).toBeVisible();
    await page.keyboard.press("Escape");

    await panel.getByRole("button", { name: "Log time" }).click();
    await expect(page.getByRole("dialog", { name: "Log time" })).toBeVisible();
  });
}

test("number keys and clicks switch the dashboard's game", async ({ page }) => {
  const a = await onTheGo(page, "Switch A");
  const b = await onTheGo(page, "Switch B");
  await page.request.put("api/settings", { headers: HEADERS, data: { playing: { pinnedGameId: null } } });
  await openIn(page, "handheld");
  const switcher = page.getByRole("group", { name: "Choose the game on the dashboard" });
  const panel = page.getByRole("region", { name: "Where you left off" });
  const buttons = switcher.getByRole("button");
  await expect(buttons.first()).toBeVisible();
  const at = async (title: string) => (await buttons.allTextContents()).findIndex((t) => t.endsWith(title)) + 1;
  const [na, nb] = [await at(a.title), await at(b.title)];
  expect(na).toBeGreaterThan(0);
  expect(nb).toBeGreaterThan(0);

  await page.keyboard.press(String(nb));
  await expect(panel.getByRole("button", { name: b.title })).toBeVisible();
  await expect(switcher.getByRole("button", { name: b.title })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press(String(na));
  await expect(panel.getByRole("button", { name: a.title })).toBeVisible();

  // Typing a number in a field is just typing.
  await panel.getByLabel("Area").click();
  await page.keyboard.press(String(nb));
  await expect(panel.getByLabel("Area")).toHaveValue(String(nb));
  await expect(panel.getByRole("button", { name: a.title })).toBeVisible();
  await page.keyboard.press("Escape");
  await panel.getByRole("heading", { level: 2 }).click();

  await switcher.getByRole("button", { name: b.title }).click();
  await expect(panel.getByRole("button", { name: b.title })).toBeVisible();
  await page.reload();
  await expect(panel.getByRole("button", { name: b.title })).toBeVisible();

  await page.keyboard.press("?");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" }).getByText("Switch to that game on the go")).toBeVisible();
});

test("Classic has no switcher and no number keys", async ({ page }) => {
  const a = await onTheGo(page, "Classic A");
  await page.request.put("api/settings", { headers: HEADERS, data: { playing: { pinnedGameId: a.id } } });
  await openIn(page, "classic");
  await expect(page.getByRole("button", { name: a.title }).first()).toBeVisible();
  await expect(page.getByRole("group", { name: "Choose the game on the dashboard" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Where you left off" })).toHaveCount(0);
  await page.keyboard.press("2");
  await page.keyboard.press("?");
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(help).toBeVisible();
  await expect(help.getByText("Switch to that game on the go")).toHaveCount(0);
  expect((await (await page.request.get("api/settings")).json()).playing.pinnedGameId).toBe(a.id);
});

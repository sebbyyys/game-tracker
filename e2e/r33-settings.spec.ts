/**
 * Settings as eight topics: every old address still lands on its section, search, unsaved edits across topics, the phone's
 * list and Back, and the Linux or Windows switch. Changes two settings and puts them back.
 */
import { expect, test, type Page } from "@playwright/test";
import { TOPICS } from "../apps/web/src/components/settings/topics.ts";
import { openSettings } from "./settings-helpers.ts";

const H = { "x-gt-client": "e2e" };
const shown = (page: Page) => page.locator(".st-topic:not([hidden])");
const list = (page: Page) => page.getByRole("navigation", { name: "Settings topics" });
const search = (page: Page) => page.getByRole("searchbox", { name: "Search settings" });
const results = (page: Page) => page.getByRole("navigation", { name: "Search results" });
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const OLD = ["profile", "appearance", "goals", "pick", "what-next", "bands", "platforms", "platform-icons", "tags", "achievements", "art", "sources", "prices", "notifications", "backup", "import", "duplicates", "steam", "time", "activity", "api"];

test.describe("desktop", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("the list sits beside one topic, with a status under each name", async ({ page }) => {
    await page.goto("settings");
    await expect(shown(page)).toHaveAttribute("data-topic", "looks");
    await expect(list(page).getByRole("link")).toHaveCount(TOPICS.length);
    await expect(list(page).getByRole("link", { name: /^Looks/ })).toContainText("Classic, dark");
    await expect(list(page).getByRole("link", { name: /^Looks/ })).toHaveAttribute("aria-current", "true");
    for (const topic of TOPICS) {
      await list(page).getByRole("link", { name: new RegExp(`^${topic.name}`) }).click();
      await expect(page).toHaveURL(new RegExp(`/settings#${topic.id}$`));
      await expect(shown(page)).toHaveCount(1);
      await expect(shown(page)).toHaveAttribute("data-topic", topic.id);
      for (const id of topic.sections) await expect(shown(page).locator(`#${id}`)).toBeVisible();
      expect(await sideways(page), topic.name).toBeLessThanOrEqual(0);
    }
    await expect(page.getByRole("button", { name: "All settings" })).toHaveCount(0);
  });

  test("every address the one long page had opens its topic at its section", async ({ page }) => {
    test.setTimeout(150_000);
    for (const hash of OLD) {
      await page.goto("./backlog");
      await page.goto(`settings#${hash}`);
      const topic = TOPICS.find((t) => (t.sections as readonly string[]).includes(hash))!;
      await expect(shown(page), hash).toHaveAttribute("data-topic", topic.id);
      await expect(page.locator(`#${hash}`), hash).toBeInViewport();
    }
  });

  test("a folded section opens when its address is followed, also a second time without the router", async ({ page }) => {
    await page.goto("settings#looks");
    await expect(shown(page)).toHaveAttribute("data-topic", "looks");
    for (const hash of ["tags", "platforms"]) {
      await page.goto(`settings#${hash}`);
      await expect(page.locator(`#${hash} > details`)).toHaveAttribute("open", "");
    }
  });

  test("a link to another section works from inside Settings", async ({ page }) => {
    const sec = await openSettings(page, "time");
    await sec.getByRole("link", { name: "Steam section" }).click();
    await expect(page).toHaveURL(/\/settings#steam$/);
    await expect(page.locator("#steam")).toBeInViewport();
  });

  test("search finds rows by everyday words, shows the topic, unfolds and lights up the row", async ({ page }) => {
    await page.goto("settings");
    await search(page).fill("color");
    await expect(results(page).getByRole("link", { name: /^Accent colour/ })).toContainText("Looks");
    await search(page).fill("colour");
    await expect(results(page).getByRole("link", { name: /^Accent colour/ })).toBeVisible();

    await search(page).fill("theme");
    await results(page).getByRole("link", { name: /^Theme/ }).click();
    await expect(shown(page)).toHaveAttribute("data-topic", "looks");
    await expect(shown(page).locator(".st-hit")).toContainText("Theme");

    await search(page).fill("minecraft");
    await results(page).getByRole("link", { name: /^Minecraft server/ }).click();
    await expect(shown(page)).toHaveAttribute("data-topic", "steam");
    const row = page.locator("#time article", { hasText: "Minecraft server" });
    await expect(row.locator("details").first()).toHaveAttribute("open", "");
    await expect(row.locator(".st-hit")).toBeInViewport();

    await search(page).fill("release era");
    await results(page).getByRole("link", { name: /^Release eras/ }).click();
    await expect(shown(page)).toHaveAttribute("data-topic", "playing");
    await expect(page.getByRole("group", { name: "Release eras" }).or(page.locator("#bands .st-hit")).first()).toBeInViewport();

    await search(page).fill("import");
    await expect(results(page).getByRole("link", { name: /^Import a game library/ })).toContainText("Backup and import");
    await search(page).press("Enter");
    await expect(shown(page)).toHaveAttribute("data-topic", "backup");

    await search(page).fill("zzzz");
    await expect(page.getByText("No setting matches that.")).toBeVisible();
    await search(page).fill("");
    await expect(list(page)).toBeVisible();
  });

  test("unsaved edits survive changing topic, keep their fold open and are saved together", async ({ page }) => {
    const before = await (await page.request.get("api/settings")).json();
    try {
      const goals = await openSettings(page, "goals");
      const goal = goals.getByLabel("Yearly goal (games)");
      const next = before.yearlyGoal === 31 ? "32" : "31";
      await goal.fill(next);
      const pick = await openSettings(page, "pick");
      const high = pick.locator("#st-pp-High");
      const points = String(before.priorityPoints.High + 1);
      await high.fill(points);
      const fold = pick.locator(":scope > details");
      await expect(fold.locator(":scope > summary")).toContainText("Unsaved changes");
      await fold.locator(":scope > summary").click();
      await expect(fold).toHaveAttribute("open", "");

      await list(page).getByRole("link", { name: /^Notifications/ }).click();
      await page.getByRole("switch", { name: "Count key shops for price alerts" }).click();
      const bar = page.getByRole("region", { name: "Unsaved changes" });
      for (const name of ["Goals and pace", "Pick score"]) await expect(bar).toContainText(name);
      // Leaving the app warns, as before.
      expect(await page.evaluate(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true })))).toBe(true);

      await list(page).getByRole("link", { name: /^Playing/ }).click();
      await expect(goal).toHaveValue(next);
      await expect(high).toHaveValue(points);
      await bar.getByRole("button", { name: "Save changes" }).click();
      await expect(bar).toHaveCount(0);
      const after = await (await page.request.get("api/settings")).json();
      expect(after.yearlyGoal).toBe(Number(next));
      expect(after.priorityPoints.High).toBe(Number(points));
      expect(after.prices.alertKeyshops).toBe(!before.prices.alertKeyshops);
    } finally {
      await page.request.put("api/settings", { headers: H, data: { yearlyGoal: before.yearlyGoal, priorityPoints: before.priorityPoints, prices: before.prices } });
    }
  });

  test("Linux or Windows shows only those steps, and is remembered", async ({ page }) => {
    const sec = await openSettings(page, "time");
    const os = sec.getByRole("group", { name: "This computer runs" });
    const names = sec.locator(".ts-src h4");
    await expect(os.getByRole("button", { name: "Linux & Mac" })).toHaveAttribute("aria-pressed", "true");
    await expect(names).toHaveText(["Prism, Heroic and Lutris", "Minecraft server", "Anything else"]);
    await openSettings(page, "time", "Prism, Heroic and Lutris");
    await sec.getByText("Without the script: Prism Launcher").click();
    await expect(sec.getByText("Pre-launch command (Linux and macOS)")).toBeVisible();
    await expect(sec.getByText("Pre-launch command (Windows)")).toHaveCount(0);

    await os.getByRole("button", { name: "Windows" }).click();
    await expect(names).toHaveText(["Prism Launcher", "Minecraft server", "Anything else"]);
    await page.reload();
    await expect(os.getByRole("button", { name: "Windows" })).toHaveAttribute("aria-pressed", "true");
    await openSettings(page, "time", "Prism Launcher");
    await expect(sec.getByText("Pre-launch command (Windows)")).toBeVisible();
    await expect(sec.getByText("gt-launchers.py")).toHaveCount(0);
  });
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the list first, a topic on tap, and Back returns to the list", async ({ page }) => {
    await page.goto("./backlog");
    await page.goto("settings");
    await expect(list(page).getByRole("link")).toHaveCount(TOPICS.length);
    await expect(search(page)).toBeVisible();
    await expect(shown(page)).toHaveCount(0);
    for (const el of [search(page), ...(await list(page).getByRole("link").all())]) expect((await el.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);

    await list(page).getByRole("link", { name: /^Library/ }).tap();
    await expect(shown(page)).toHaveAttribute("data-topic", "library");
    await expect(list(page)).toBeHidden();
    const back = page.getByRole("button", { name: "All settings" });
    expect((await back.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
    await page.goBack();
    await expect(list(page)).toBeVisible();
    await expect(page).toHaveURL(/\/settings$/);

    await page.goForward();
    await expect(shown(page)).toHaveAttribute("data-topic", "library");
    await back.tap();
    await expect(list(page)).toBeVisible();
    await expect(page).toHaveURL(/\/settings$/);
    // The list was not stacked on itself: the next Back leaves Settings.
    await page.goBack();
    await expect(page).toHaveURL(/\/backlog$/);
  });

  test("an address opens its topic, All settings goes to the list, and nothing scrolls sideways", async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto("settings#goals");
    await expect(shown(page)).toHaveAttribute("data-topic", "playing");
    await page.getByRole("button", { name: "All settings" }).tap();
    await expect(list(page)).toBeVisible();
    for (const topic of TOPICS) {
      await list(page).getByRole("link", { name: new RegExp(`^${topic.name}`) }).tap();
      await expect(shown(page)).toHaveAttribute("data-topic", topic.id);
      await page.waitForLoadState("networkidle");
      expect(await sideways(page), topic.name).toBeLessThanOrEqual(0);
      await page.getByRole("button", { name: "All settings" }).tap();
    }
  });

  test("a search result opens its topic at the row", async ({ page }) => {
    await page.goto("settings");
    await search(page).fill("weekly digest");
    await results(page).getByRole("link", { name: /^Weekly digest/ }).tap();
    await expect(shown(page)).toHaveAttribute("data-topic", "notifications");
    await expect(shown(page).locator(".st-hit")).toBeInViewport();
    await page.goBack();
    await expect(search(page)).toBeVisible();
    await expect(shown(page)).toHaveCount(0);
  });
});

/**
 * Round 34: share cards. From a finished run (Finished, Ticket, Poster), after marking a game complete, and for a year
 * (wall and summary). Its own made-up games in a year of their own, deleted afterwards. Needs AUTH_MODE=none, or
 * E2E_PASSWORD.
 */
import fs from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const HEADERS = { "x-gt-client": "1" };
const STAMP = Date.now() % 100_000;
const YEAR = 2001;
const made: number[] = [];
let arty = { id: 0, title: "" };
let bare = { id: 0, title: "" };

test.use({ viewport: { width: 1280, height: 860 } });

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

async function game(page: Page, name: string) {
  const title = `Zz e2e share ${name} ${STAMP}`;
  const id = (await post(page, "api/games", { title, platform: "PC" })).id as number;
  made.push(id);
  return { id, title };
}

/** A made-up box cover. */
async function cover(page: Page, id: number) {
  const base64 = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 600;
    c.height = 900;
    const x = c.getContext("2d")!;
    x.fillStyle = "#b3261e";
    x.fillRect(0, 0, 600, 900);
    x.fillStyle = "#ffd166";
    x.fillRect(150, 200, 300, 300);
    return c.toDataURL("image/png").split(",")[1]!;
  });
  const res = await page.request.post(`api/games/${id}/art/custom?slot=cover`, { headers: HEADERS, multipart: { file: { name: "c.png", mimeType: "image/png", buffer: Buffer.from(base64, "base64") } } });
  expect(res.ok(), `cover: ${res.status()}`).toBeTruthy();
}

test.beforeAll(async ({ browser }, info) => {
  const page = await browser.newPage({ baseURL: info.project.use.baseURL });
  await signIn(page);
  arty = await game(page, "arty");
  await cover(page, arty.id);
  await post(page, `api/games/${arty.id}/complete`, { startedOn: `${YEAR}-03-02`, completedOn: `${YEAR}-03-14`, score: 9, played: 41 * 60, notes: "A made-up line about the ending." });
  bare = await game(page, "a very long made-up title that has to wrap over several lines");
  await post(page, `api/games/${bare.id}/complete`, { completedOn: `${YEAR}-04-01`, score: 7, played: 600 });
  await page.close();
});

test.afterAll(async ({ browser }, info) => {
  const page = await browser.newPage({ baseURL: info.project.use.baseURL });
  await signIn(page);
  for (const id of made) await page.request.delete(`api/games/${id}`, { headers: HEADERS });
  await page.close();
});

const share = (page: Page) => page.locator("dialog[open]").filter({ has: page.getByRole("heading", { name: "Share" }) });
const preview = (page: Page) => share(page).locator(".sh-stage img");
const drawn = (page: Page) => expect(share(page).locator(".sh-stage[aria-busy=false] img")).toBeVisible();
const choose = async (page: Page, name: string) => {
  await share(page).getByRole("button", { name, exact: true }).click();
  await drawn(page);
};

const pngSize = (b: Buffer) => {
  expect(b.subarray(1, 4).toString()).toBe("PNG");
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};

/** The bytes of the picture in the preview. */
async function picture(page: Page) {
  await drawn(page);
  const bytes = await preview(page).evaluate(async (img: HTMLImageElement) => Array.from(new Uint8Array(await (await fetch(img.src)).arrayBuffer()).slice(0, 24)));
  return pngSize(Buffer.from(bytes));
}

async function openRun(page: Page, id: number) {
  await page.goto(`completed?game=${id}`);
  await page.getByRole("tab", { name: "Runs" }).click();
  await page.getByRole("button", { name: /^Share Run/ }).click();
  await drawn(page);
}

async function openYear(page: Page) {
  await page.goto(`wrapped?year=${YEAR}`);
  // The story opens first.
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await drawn(page);
}

test("a finished run: three cards, three sizes, switches and a PNG download", async ({ page }) => {
  await signIn(page);
  await openRun(page, arty.id);
  const dlg = share(page);
  await expect(preview(page)).toHaveAttribute("alt", new RegExp(`^Finished game card for ${arty.title}: Finished March ${YEAR}, 41h played, 9 out of 10\\. Post`));
  expect(await picture(page)).toEqual([1080, 1350]);

  await choose(page, "Ticket");
  await expect(preview(page)).toHaveAttribute("alt", /^Ticket card for /);
  await choose(page, "Poster");
  await expect(preview(page)).toHaveAttribute("alt", /^Poster card for /);
  await choose(page, "Finished");

  await choose(page, "Story 9:16");
  expect(await picture(page)).toEqual([1080, 1920]);
  await choose(page, "Square");
  expect(await picture(page)).toEqual([1080, 1080]);
  await choose(page, "Post 4:5");

  for (const on of ["Score", "Hours played", "Month finished"]) await expect(dlg.getByRole("checkbox", { name: on })).toBeChecked();
  for (const off of ["Platform", "Exact dates", "A line from my review", "Made with Game Tracker"]) await expect(dlg.getByRole("checkbox", { name: off })).not.toBeChecked();
  await expect(dlg.getByRole("checkbox", { name: /^Achievements/ })).toBeDisabled();
  await dlg.getByRole("checkbox", { name: "Score" }).uncheck();
  await expect(preview(page)).not.toHaveAttribute("alt", /out of 10/);
  await dlg.getByRole("checkbox", { name: "Score" }).check();
  await dlg.getByRole("checkbox", { name: "Platform" }).check();
  await dlg.getByRole("checkbox", { name: "Exact dates" }).check();
  await dlg.getByRole("checkbox", { name: "A line from my review" }).check();
  await expect(preview(page)).toHaveAttribute("alt", new RegExp(`Started 2 March, Finished 14 March ${YEAR}.*PC.*A made-up line`));

  await drawn(page);
  const [dl] = await Promise.all([page.waitForEvent("download"), dlg.getByRole("button", { name: "Download" }).click()]);
  expect(dl.suggestedFilename()).toBe(`zz-e2e-share-arty-${STAMP}-finished-post.png`);
  expect(pngSize(fs.readFileSync((await dl.path())!))).toEqual([1080, 1350]);

  // Esc closes this window only; the game stays open behind it.
  await page.keyboard.press("Escape");
  await expect(dlg).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Share Run/ })).toBeFocused();

  // Size and switches are remembered, except the two private ones.
  await page.reload();
  await page.getByRole("tab", { name: "Runs" }).click();
  await page.getByRole("button", { name: /^Share Run/ }).click();
  await drawn(page);
  await expect(dlg.getByRole("checkbox", { name: "Platform" })).toBeChecked();
  await expect(dlg.getByRole("checkbox", { name: "Exact dates" })).not.toBeChecked();
  await expect(dlg.getByRole("checkbox", { name: "A line from my review" })).not.toBeChecked();
});

test("a game without art starts on the ticket and can't be a poster", async ({ page }) => {
  await signIn(page);
  await openRun(page, bare.id);
  const dlg = share(page);
  await expect(dlg.getByRole("button", { name: "Ticket", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(dlg.getByRole("button", { name: "Poster", exact: true })).toBeDisabled();
  await expect(dlg.getByText("Poster needs a picture, and this game has none.")).toBeVisible();
  await choose(page, "Finished");
  expect(await picture(page)).toEqual([1080, 1350]);
});

test("Share and Copy are offered only where the browser has them", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "share", { configurable: true, value: undefined });
    Object.defineProperty(navigator, "canShare", { configurable: true, value: undefined });
    Object.defineProperty(window, "ClipboardItem", { configurable: true, value: undefined });
  });
  await signIn(page);
  await openRun(page, arty.id);
  await expect(share(page).getByRole("button", { name: "Download" })).toBeEnabled();
  await expect(share(page).getByRole("button", { name: "Share", exact: true })).toHaveCount(0);
  await expect(share(page).getByRole("button", { name: "Copy" })).toHaveCount(0);
});

test("Share hands the PNG to the browser, and cancelling is not an error", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { shared: string[] };
    w.shared = [];
    Object.defineProperty(navigator, "canShare", { configurable: true, value: () => true });
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async ({ files }: { files: File[] }) => {
        w.shared.push(`${files[0]!.name} ${files[0]!.type}`);
        throw new DOMException("cancelled", "AbortError");
      },
    });
  });
  await signIn(page);
  await openRun(page, arty.id);
  await share(page).getByRole("button", { name: "Share", exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { shared: string[] }).shared)).toEqual([`zz-e2e-share-arty-${STAMP}-finished-post.png image/png`]);
  await expect(share(page).getByRole("status")).toHaveText("");
});

test("after marking a game complete, the toast offers Share and keeps Undo", async ({ page }) => {
  await signIn(page);
  const g = await game(page, "toast");
  await post(page, `api/games/${g.id}/start`, { target: "Main" });
  await page.goto(`playing?game=${g.id}`);
  await page.locator(".drawer").getByRole("button", { name: /complete/i }).first().click();
  await page.getByRole("dialog", { name: "Mark complete" }).getByRole("button", { name: "Mark complete" }).click();
  const toast = page.locator(".toast").filter({ hasText: `${g.title} marked complete.` });
  await toast.getByRole("button", { name: "Share" }).click();
  await drawn(page);
  await expect(share(page).getByText(g.title)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(share(page)).toHaveCount(0);
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await (await page.request.get(`api/games/${g.id}`)).json()).completions.length).toBe(0);
});

test("the year: a wall with a game left out, and a summary", async ({ page }) => {
  await signIn(page);
  await openYear(page);
  const dlg = share(page);
  await expect(preview(page)).toHaveAttribute("alt", new RegExp(`^Year wall for ${YEAR}: 2 games finished, 51 hours played`));
  await dlg.getByText("Choose games").click();
  await dlg.getByRole("checkbox", { name: bare.title }).uncheck();
  await expect(preview(page)).toHaveAttribute("alt", new RegExp(`^Year wall for ${YEAR}: 1 game finished, 41 hours played\\. Covers of ${arty.title}\\.`));
  await dlg.getByRole("checkbox", { name: arty.title }).uncheck();
  await expect(dlg.getByText("Choose at least one game.")).toBeVisible();
  await expect(dlg.getByRole("button", { name: "Download" })).toBeDisabled();
  await dlg.getByRole("button", { name: "Choose all" }).click();
  await drawn(page);
  await choose(page, "Summary");
  await expect(preview(page)).toHaveAttribute("alt", new RegExp(`^Year summary card for ${YEAR}: favourite ${arty.title}, 9 out of 10, 2 games finished`));
  await choose(page, "Story 9:16");
  expect(await picture(page)).toEqual([1080, 1920]);
  const [dl] = await Promise.all([page.waitForEvent("download"), dlg.getByRole("button", { name: "Download" }).click()]);
  expect(dl.suggestedFilename()).toBe(`${YEAR}-summary-story.png`);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the window fits with no sideways scroll, preview on top", async ({ page }) => {
    await signIn(page);
    for (const open of [() => openRun(page, arty.id), () => openYear(page)]) {
      await open();
      const wide = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll("dialog[open], dialog[open] .db")].map((e) => e.scrollWidth - e.clientWidth));
      expect(Math.max(...wide)).toBeLessThanOrEqual(0);
      // Both in one go: the window may still be sliding up, and two separate readings catch it in two places.
      const gap = await share(page).evaluate((d) => d.querySelector(".sh-opts")!.getBoundingClientRect().top - d.querySelector(".sh-stage")!.getBoundingClientRect().bottom);
      expect(gap).toBeGreaterThanOrEqual(0);
    }
  });
});

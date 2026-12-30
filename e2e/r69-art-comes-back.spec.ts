/**
 * Round 69: a picture that failed comes back by itself, without a reload. The server runs with lookups off, so the pictures
 * are our own uploads and page.route plays the failing host. Makes its own games and deletes them. Needs AUTH_MODE=none.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });

const HEADERS = { "x-gt-client": "1" };
const STAMP = Date.now() % 100_000;
const LOOKS = ["classic", "midnight", "lamplight", "handheld"] as const;
const SIZES = [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
];

let made: number[] = [];
let count = 0;

test.afterEach(async ({ page }) => {
  for (const id of made.splice(0)) await page.request.delete(`api/games/${id}`, { headers: HEADERS });
});

/** A plain two-colour picture of the given size. */
async function picture(page: Page, width: number, height: number) {
  const b64 = await page.evaluate(
    ([w, h]) => {
      const c = Object.assign(document.createElement("canvas"), { width: w, height: h });
      const x = c.getContext("2d")!;
      x.fillStyle = "#1d4ed8";
      x.fillRect(0, 0, w!, h!);
      x.fillStyle = "#ffd34d";
      x.fillRect(w! * 0.6, h! * 0.15, w! * 0.3, h! * 0.3);
      return c.toDataURL("image/png").split(",")[1]!;
    },
    [width, height] as const,
  );
  return Buffer.from(b64, "base64");
}

/** A game of this spec's own with a cover and a banner, started, waiting or finished. */
async function game(page: Page, status: "playing" | "backlog" | "completed") {
  const title = `AAA Back ${status} ${STAMP}-${++count}`;
  const res = await page.request.post("api/games", { headers: HEADERS, data: { title } });
  expect(res.ok(), `add: ${res.status()}`).toBeTruthy();
  const id = (await res.json()).result.id as number;
  made.push(id);
  for (const [slot, width, height] of [["cover", 600, 900], ["banner", 920, 430]] as const) {
    const up = await page.request.post(`api/games/${id}/art/custom?slot=${slot}`, { headers: { ...HEADERS, "content-type": "image/png" }, data: await picture(page, width, height) });
    expect(up.ok(), `${slot}: ${up.status()}`).toBeTruthy();
  }
  if (status === "playing") expect((await page.request.post(`api/games/${id}/start`, { headers: HEADERS, data: { target: "Main" } })).ok()).toBeTruthy();
  if (status === "completed") expect((await page.request.post(`api/games/${id}/complete`, { headers: HEADERS, data: { score: 9 } })).ok()).toBeTruthy();
  return { id, title };
}

/** What the picture host answers for one game now, how often it was asked, and the background probes among those. */
async function host(page: Page, id: number) {
  const h = { status: 200, asked: 0, probes: 0 };
  await page.route(new RegExp(`/api/games/${id}/art/`), (r) => {
    h.asked++;
    if (r.request().resourceType() === "fetch") h.probes++;
    return h.status === 200 ? r.continue() : r.fulfill({ status: h.status, body: "no" });
  });
  return h;
}

const pictures = (root: Page | Locator, id: number) => root.locator(`img[src*="api/games/${id}/art/"]`);
const anyShown = (imgs: Locator) => imgs.evaluateAll((all) => (all as HTMLImageElement[]).some((i) => i.complete && i.naturalWidth > 0));

/** Client-side navigation: what the page has learnt about its pictures stays. */
const go = (page: Page, to: string) =>
  page.evaluate((p) => {
    history.pushState({}, "", p);
    dispatchEvent(new PopStateEvent("popstate"));
  }, to);

for (const look of LOOKS)
  for (const size of SIZES)
    test(`${look} ${size.width}: a picture that failed comes back by itself`, async ({ page }) => {
      test.setTimeout(150_000);
      await page.setViewportSize(size);
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      // A phone's backlog list has no pictures, so its cover grid stands in for the thumbnails there.
      await page.addInitScript(
        ([style, backlogView]) => {
          localStorage.setItem("gt-style", style!);
          localStorage.setItem("gt.backlog.view", backlogView!);
          localStorage.setItem("gt.completed.view", "wall");
        },
        [look, size.width < 700 ? "gallery" : "table"],
      );
      await page.goto("./");
      const playing = await game(page, "playing");
      const backlog = await game(page, "backlog");
      const completed = await game(page, "completed");

      const spots = [
        { name: "Now playing", url: "playing", g: playing, root: () => page.locator("main") },
        { name: "Backlog thumbs", url: "backlog", g: backlog, root: () => page.locator("main") },
        { name: "Completed cover wall", url: "completed", g: completed, root: () => page.locator("main .gl-wall") },
        { name: "game window", url: `completed?game=${completed.id}`, g: completed, root: () => page.getByRole("dialog", { name: completed.title }) },
      ];
      const hosts = new Map<number, Awaited<ReturnType<typeof host>>>();
      for (const g of [playing, backlog, completed]) hosts.set(g.id, await host(page, g.id));
      const soft = expect.configure({ soft: true });

      // Healthy pictures cost nothing extra.
      await page.goto("playing");
      await page.getByText(playing.title).first().scrollIntoViewIfNeeded();
      await expect.poll(() => anyShown(pictures(page.locator("main"), playing.id))).toBe(true);
      expect(hosts.get(playing.id)!.probes).toBe(0);

      for (const spot of spots) {
        const h = hosts.get(spot.g.id)!;
        const imgs = pictures(spot.root(), spot.g.id);
        h.status = 502;
        h.asked = 0;
        await page.goto(spot.url);
        await page.evaluate(() => ((window as unknown as { mark: number }).mark = 1));
        // The backlog is long: search for the game, as its row is far down.
        if (spot.url === "backlog") await page.getByRole("searchbox", { name: "Search backlog titles" }).fill(spot.g.title);
        await spot.root().getByText(spot.g.title).first().scrollIntoViewIfNeeded();
        await expect.poll(() => h.asked, { message: `${spot.name}: asked` }).toBeGreaterThan(0);
        await expect(imgs, `${spot.name}: falls back`).toHaveCount(0);
        h.status = 200;
        await soft.poll(() => anyShown(imgs), { message: `${spot.name}: comes back`, timeout: 25_000 }).toBe(true);
        expect(await page.evaluate(() => (window as unknown as { mark?: number }).mark), `${spot.name}: no reload`).toBe(1);
      }

      // "There is none" is settled: not asked again, whatever happens afterwards.
      const h = hosts.get(playing.id)!;
      h.status = 404;
      h.asked = 0;
      await page.goto("playing");
      await page.getByText(playing.title).first().scrollIntoViewIfNeeded();
      await expect.poll(() => h.asked).toBeGreaterThan(0);
      await expect(pictures(page.locator("main"), playing.id)).toHaveCount(0);
      await page.waitForTimeout(1000);
      const asked = h.asked;
      await go(page, "completed");
      await expect(page.getByText(completed.title).first()).toBeVisible();
      await go(page, "playing");
      await expect(page.getByText(playing.title).first()).toBeVisible();
      await page.evaluate(() => {
        dispatchEvent(new Event("online"));
        dispatchEvent(new Event("focus"));
      });
      await page.waitForTimeout(4000);
      soft(h.asked, "a settled 404 is not asked again").toBe(asked);
      expect(errors).toEqual([]);
    });

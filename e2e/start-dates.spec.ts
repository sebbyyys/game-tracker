/**
 * Start dates: start a backlog game with a past start date, mark it complete, see Started and Days to finish on
 * Completed, then undo both (real dev app; counts end where they began). Needs AUTH_MODE=none, or E2E_PASSWORD.
 */
import { expect, test, type Page } from "@playwright/test";
import { startSelecting } from "./backlog-helpers.ts";

test.use({ viewport: { width: 1440, height: 900 } });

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

const counts = async (page: Page) => (await (await page.request.get("api/counts")).json()) as { backlog: number; playing: number; completed: number };
const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toLocaleDateString("sv");

test("start with a past date, mark complete, see Started and Days to finish, undo both", async ({ page }) => {
  await signIn(page);
  const before = await counts(page);
  const view = (await (await page.request.get("api/views/backlog")).json()) as { rows: { game: { id: number; title: string } }[] };
  const title = view.rows[0]!.game.title;
  const re = new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  // Undo by the activity log, not by reading response bodies (a body can be gone once the page moves on).
  const lastActivity = async () => ((await (await page.request.get("api/activity?limit=1")).json()) as { items: { id: number }[] }).items[0]?.id ?? 0;
  const mark = await lastActivity();

  try {
    await page.goto("backlog");
    await page.getByRole("searchbox", { name: "Search backlog titles" }).fill(title);
    await startSelecting(page);
    await page.getByRole("row", { name: re }).first().getByRole("checkbox", { name: "Select row" }).check();
    await page.getByRole("region", { name: "Edit selected rows" }).getByRole("button", { name: "Start playing" }).click();
    const start = page.getByRole("dialog", { name: "Start playing" });
    await expect(start.getByLabel("Started on")).toHaveValue(iso(0));
    await start.getByLabel("Started on").fill(iso(9));
    await start.getByRole("button", { name: "Start playing" }).click();
    await expect.poll(async () => (await counts(page)).playing).toBe(before.playing + 1);

    await page.goto("playing");
    const chevron = page.getByRole("button", { name: `Quick edit ${title}`, exact: true });
    const top = page.locator(".hero-slide", { has: page.getByRole("heading", { name: title, exact: true }) });
    await expect(chevron.or(top)).toBeVisible();
    if (await chevron.isVisible()) await chevron.click(); // opens the editor
    else {
      await top.getByRole("button", { name: "More", exact: true }).click();
      await page.getByRole("menuitem", { name: "Quick edit" }).click();
    }
    await page.getByRole("group", { name: `Edit ${title}` }).getByRole("button", { name: "Mark complete" }).click();
    const dlg = page.getByRole("dialog", { name: "Mark complete" });
    await expect(dlg.getByLabel("Started on")).toHaveValue(iso(9));
    await dlg.getByRole("button", { name: "Mark complete" }).click();
    await expect.poll(async () => (await counts(page)).completed).toBe(before.completed + 1);

    await page.goto("completed");
    await expect(page.getByRole("columnheader", { name: /Started/ })).toBeVisible();
    await expect(page.getByRole("columnheader", { name: /Days to finish/ })).toBeVisible();
    const crow = page.getByRole("row", { name: re }).first();
    await expect(crow).toContainText("10");
  } finally {
    const log = (await (await page.request.get("api/activity?limit=20")).json()) as { items: { id: number; action: string; undoneAt: string | null }[] };
    const mine = log.items.filter((a) => a.id > mark && !a.undoneAt && (a.action === "game.complete" || a.action === "game.startPlaying"));
    for (const a of mine) await page.request.post(`api/activity/${a.id}/undo`, { headers: { "x-gt-client": "1" } }); // newest first
  }
  await expect.poll(() => counts(page)).toMatchObject({ backlog: before.backlog, playing: before.playing, completed: before.completed });
});

import { expect, type Locator, type Page } from "@playwright/test";
import { TOPICS } from "../apps/web/src/components/settings/topics.ts";

/** Settings shows one topic at a time, so a check of "the whole page" visits the list and every topic. */
export const SETTINGS_PATHS = ["settings", ...TOPICS.map((t) => `settings#${t.id}`)];

/** Go to a section by its address, which opens its topic there, and open the folded parts named. */
export async function openSettings(page: Page, section: string, ...folds: string[]): Promise<Locator> {
  await page.goto(`settings#${section}`);
  const sec = page.locator(`#${section}`);
  await expect(sec).toBeVisible();
  for (const title of folds) await openFold(sec, title);
  return sec;
}

/** Open a folded part by its title. No effect when it is open already. */
export async function openFold(scope: Locator, title: string) {
  const summary = scope.locator("summary").filter({ has: scope.page().locator("h2, h3, h4").getByText(title, { exact: true }) });
  const fold = summary.locator("xpath=..");
  if ((await fold.getAttribute("open")) === null) await summary.click();
  await expect(fold).toHaveAttribute("open", "");
}

import { expect, type Page } from "@playwright/test";

/**
 * "Progress towards game length" is off by default, and other spec files save the whole settings document, so specs
 * that look at progress (or at its absence) set it first. Returns whether it was on before.
 */
export async function setProgress(page: Page, on: boolean): Promise<boolean> {
  const s = (await (await page.request.get("api/settings")).json()) as { playing?: { showProgress?: boolean } };
  const was = s.playing?.showProgress === true;
  if (was !== on) {
    const res = await page.request.put("api/settings", { headers: { "x-gt-client": "1" }, data: { playing: { ...s.playing, showProgress: on } } });
    expect(res.ok(), `api/settings: ${res.status()}`).toBeTruthy();
  }
  return was;
}

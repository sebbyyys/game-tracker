/** "Check my data": the findings, and marking one as fine. Checking only reads; the mark is kept in the settings. */
import { checkData, MAX_HIDDEN_FINDINGS, type DataCheckResult } from "@gt/core/server";
import type { ActivitySource, Mutation } from "../activity.ts";
import type { Db } from "../db/client.ts";
import { listSessions, loadTrackerData } from "./data.ts";
import { NotFoundError } from "./errors.ts";
import { findDuplicates } from "./merge.ts";
import { getSettings, saveSettings } from "./settings.ts";

export async function runDataCheck(db: Db, today: string): Promise<DataCheckResult> {
  const [data, sessions, pairs, settings] = await Promise.all([loadTrackerData(db), listSessions(db), findDuplicates(db), getSettings(db)]);
  const duplicates = pairs.map((p) => ({ match: p.match, a: p.a.game.id, b: p.b.game.id }));
  return checkData({ data, sessions, duplicates, today, hidden: settings.dataCheck.hidden });
}

/** Mark a finding as fine (`fine`), or show it again. One undoable activity. */
export async function markFinding(db: Db, key: string, fine: boolean, today: string, source: ActivitySource): Promise<Mutation<{ hidden: number }>> {
  const check = await runDataCheck(db, today);
  const found = [...check.findings, ...check.hidden].find((f) => f.key === key);
  if (fine && !found) throw new NotFoundError("That has changed since the page loaded. Reload the page and try again.");
  const name = found ? `"${found.game.title}"` : "a finding";
  const m = await saveSettings(
    db,
    (s) => {
      const rest = s.dataCheck.hidden.filter((k) => k !== key);
      return { dataCheck: { hidden: fine ? [...rest, key].slice(-MAX_HIDDEN_FINDINGS) : rest } };
    },
    source,
    fine ? `Marked ${name} as fine in Check my data` : `Showing ${name} in Check my data again`,
  );
  return { result: { hidden: m.result.dataCheck.hidden.length }, activityId: m.activityId };
}

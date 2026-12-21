import { and, eq } from "drizzle-orm";
import type { DayMinutes } from "@gt/core";
import { restoreOp, type UndoOp } from "../activity.ts";
import type { Tx } from "../db/client.ts";
import { playSessions } from "../db/schema.ts";

/**
 * Add `parts` to the playthrough's rows for one source (Steam by default; one per day): bumps the day's row or inserts it. Returns the playthrough's
 * new last-played date. Undo ops are appended to `undo`.
 */
export async function addSteamDays(tx: Tx, ptId: number, parts: DayMinutes[], undo: UndoOp[], src: { source: string; label: string } = { source: "steam", label: "Steam" }): Promise<void> {
  for (const part of parts) {
    const [row] = await tx
      .select()
      .from(playSessions)
      .where(and(eq(playSessions.playthroughId, ptId), eq(playSessions.playedOn, part.date), eq(playSessions.source, src.source)))
      .for("update");
    if (row) {
      undo.push(restoreOp("playSessions", row, { minutes: row.minutes + part.minutes }));
      await tx.update(playSessions).set({ minutes: row.minutes + part.minutes }).where(eq(playSessions.id, row.id));
    } else {
      const [s] = await tx
        .insert(playSessions)
        .values({ playthroughId: ptId, playedOn: part.date, minutes: part.minutes, note: `From ${src.label}`, source: src.source })
        .returning({ id: playSessions.id });
      undo.push({ op: "delete", table: "playSessions", id: s!.id });
    }
  }
}

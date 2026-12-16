/** The few fields the pick explanation reads, so both the backlog row and the drawer can pass theirs. */
export interface PickTipRow {
  game: { priority?: string | null };
  row: { pickScore?: number | null; pickRank?: number | null; lengthBucket?: string | null };
}

/** Hover text for the Pick column: where the score comes from and, for a tie, how the order inside it is decided. */
export function pickTip(r: PickTipRow, tiedWith: number, points?: Record<string, number>): string | undefined {
  const row = r.row;
  if (row.pickScore == null) return undefined;
  const pr = r.game.priority ?? "Unset";
  const prio = points?.[pr];
  const parts = [`Pick score ${row.pickScore}`];
  if (prio != null) {
    const bonus = row.pickScore - prio;
    parts[0] += `: priority ${pr === "Unset" ? "not set" : pr} gives ${prio}${row.lengthBucket ? `, ${row.lengthBucket.toLowerCase()} length gives ${bonus}` : ""}.`;
  }
  if (tiedWith > 1) parts.push(`${tiedWith} games share this score, so they share rank ${row.pickRank}. Among them the shorter main story comes first, then the title.`);
  return parts.join(" ");
}

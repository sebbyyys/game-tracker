const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-12" → "12 Dec" (adds the year when it differs from `today`'s year). */
export function shortDate(iso: string | null | undefined, today?: string): string {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  const base = `${d} ${MONTHS[m - 1]}`;
  return today && today.slice(0, 4) === String(y) ? base : `${base} ${y}`;
}

export const ago = (days: number | null | undefined): string =>
  days == null ? "—" : days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;

/**
 * "Last played" for a Now playing row, the same wording everywhere:
 * "today" / "yesterday" / "12 days ago"; never played: "not yet, started today" / "never, started 16 Oct";
 * no start date and nothing logged: "never".
 */
export function lastPlayedText(
  row: { lastPlayedOn: string | null; daysSincePlayed: number | null; startedOn: string | null; daysActive: number | null },
  today: string,
): string {
  if (row.lastPlayedOn) return ago(row.daysSincePlayed);
  if (row.startedOn) return row.daysActive === 0 ? "not yet, started today" : `never, started ${shortDate(row.startedOn, today)}`;
  return "never";
}

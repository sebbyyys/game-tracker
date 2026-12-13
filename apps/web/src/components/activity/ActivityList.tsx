import type { ActivityItem } from "../../lib/types.ts";

const SOURCE: Record<string, string> = { ui: "You", api: "API", cli: "Import" };
const dayKey = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};
const dayLabel = (iso: string) => {
  const d = new Date(iso);
  const now = new Date();
  const yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (dayKey(iso) === dayKey(now.toISOString())) return "Today";
  if (dayKey(iso) === dayKey(yest.toISOString())) return "Yesterday";
  return d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" });
};
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

/** Activity entries grouped by day. Rows are stacked on phones (no horizontal scroll). */
export function ActivityList({ items, busyId, undone, onUndo }: { items: ActivityItem[]; busyId: number | null; undone: ReadonlyMap<number, string>; onUndo: (it: ActivityItem) => void }) {
  const groups: { key: string; label: string; items: ActivityItem[] }[] = [];
  for (const it of items) {
    const key = dayKey(it.at);
    const g = groups[groups.length - 1];
    if (g && g.key === key) g.items.push(it);
    else groups.push({ key, label: dayLabel(it.at), items: [it] });
  }
  return (
    <div className="act-days">
      {groups.map((g) => (
        <section key={g.key} aria-label={g.label}>
          <h3 className="act-day">{g.label}</h3>
          <ul className="act-list">
            {g.items.map((it) => {
              const isUndone = Boolean(it.undoneAt || undone.has(it.id));
              return (
                <li key={it.id} className={`act-row${isUndone ? " done" : ""}`}>
                  <span className="act-meta">
                    <time className="act-time" dateTime={it.at}>{time(it.at)}</time>
                    <span className="act-by">{SOURCE[it.source] ?? it.source}</span>
                  </span>
                  <span className="act-what">{it.summary}</span>
                  <span className="act-act">
                    {isUndone ? (
                      <span className="muted">Undone</span>
                    ) : it.undoable ? (
                      <button type="button" className="btn" disabled={busyId === it.id} onClick={() => onUndo(it)}>Undo</button>
                    ) : null}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

import type { CSSProperties } from "react";
import { Archive, Check, Pencil, Plus, Search, Settings2, Tag, Trash2, Undo2, Upload, type LucideIcon } from "lucide-react";
import { Icon } from "../ui.tsx";
import type { ActivityItem } from "../../lib/types.ts";
import { AchievementsIcon, ListsIcon, PlayingIcon, StartIcon, TimeIcon } from "../icons/OwnIcon.tsx";

/** Each entry gets an icon tinted by what kind of change it was: green for finishing, blue for play, gold for achievements, cyan for lookup, orange for deletes. */
function kind(action: string): { icon: LucideIcon; hue: string } {
  const [area = "", verb = ""] = action.split(".");
  if (area === "undo" || action === "undo") return { icon: Undo2, hue: "neutral" };
  if (verb === "delete" || verb === "remove") return { icon: Trash2, hue: "warn" };
  if (area === "completion" || verb === "complete") return { icon: Check, hue: "done" };
  if (verb === "startPlaying" || area === "playthrough") return { icon: StartIcon, hue: "play" };
  if (area === "session") return { icon: TimeIcon, hue: "play" };
  if (area === "achievement") return { icon: AchievementsIcon, hue: "goal" };
  if (area === "list") return { icon: ListsIcon, hue: "done" };
  if (area === "lookup") return { icon: Search, hue: "lookup" };
  if (area === "settings") return { icon: Settings2, hue: "neutral" };
  if (area === "import" || action.startsWith("import") || area === "restore") return { icon: Upload, hue: "backlog" };
  if (area === "backup") return { icon: Archive, hue: "neutral" };
  if (verb.startsWith("tag")) return { icon: Tag, hue: "neutral" };
  if (verb === "create") return { icon: Plus, hue: "backlog" };
  if (verb === "update") return { icon: Pencil, hue: "neutral" };
  return { icon: PlayingIcon, hue: "neutral" };
}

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
          <h3 className="act-day">{g.label} <span className="act-n">{g.items.length}</span></h3>
          <ul className="act-list">
            {g.items.map((it) => {
              const ki = kind(it.action);
              const isUndone = Boolean(it.undoneAt || undone.has(it.id));
              return (
                <li key={it.id} className={`act-row${isUndone ? " done" : ""}`}>
                  <span className="act-ico" style={{ "--h": ki.hue === "warn" ? "var(--warn)" : `var(--h-${ki.hue})` } as CSSProperties}>
                    <Icon icon={ki.icon} small />
                  </span>
                  <span className="act-what">{it.summary}</span>
                  <span className="act-meta">
                    <time className="act-time" dateTime={it.at}>{time(it.at)}</time>
                    <span className="act-by">{it.by && it.source === "ui" ? it.by : (SOURCE[it.source] ?? it.source)}</span>
                  </span>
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

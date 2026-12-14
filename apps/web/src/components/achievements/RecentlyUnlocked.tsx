import { Check } from "lucide-react";
import { shortDate } from "../../lib/dates.ts";
import type { Achievement } from "../../lib/types.ts";
import { Icon, Panel } from "../ui.tsx";
import { today } from "./AchievementDialog.tsx";

/** The latest unlocks across all games (by unlock date, then newest row first). */
export function RecentlyUnlocked({ items, title, onOpenGame }: { items: Achievement[]; title: (id: number) => string; onOpenGame: (id: number) => void }) {
  const recent = items
    .filter((a) => a.status === "Unlocked" && a.unlockedOn)
    .sort((a, b) => (b.unlockedOn! < a.unlockedOn! ? -1 : b.unlockedOn! > a.unlockedOn! ? 1 : b.id - a.id))
    .slice(0, 6);
  if (recent.length === 0) return null;
  return (
    <Panel title="Recently unlocked" className="ach-recent">
      <ul>
        {recent.map((a) => (
          <li key={a.id}>
            <span className="ach-rn">
              <Icon icon={Check} />
              {a.name}
            </span>
            <span className="ach-rg">
              <button type="button" className="rowlink" onClick={() => onOpenGame(a.gameId)}>
                {title(a.gameId)}
              </button>
              {` on ${shortDate(a.unlockedOn, today())}`}
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

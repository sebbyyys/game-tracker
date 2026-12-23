import { X } from "lucide-react";
import { useMemo } from "react";
import { formatDuration, pluralize, weekDigest, type PlayDay } from "@gt/core";
import { dayShort } from "../../lib/calendar.ts";
import { useAchievements } from "../../lib/queries.ts";
import { useGameDrawer } from "../../router.tsx";
import { Button, Icon } from "../ui.tsx";
import { AchievementsIcon } from "../icons/OwnIcon.tsx";

/** What one week held: hours, days played, sessions, each game with its minutes, and the achievements unlocked in it. */
export function WeekCard({ monday, days, onOpenWeek, onClose }: { monday: string; days: readonly PlayDay[]; onOpenWeek: () => void; onClose: () => void }) {
  const w = useMemo(() => weekDigest(days, monday), [days, monday]);
  const drawer = useGameDrawer();
  const ach = useAchievements();
  const titles = useMemo(() => new Map(days.flatMap((d) => d.games.map((g) => [g.gameId, g.title] as const))), [days]);
  const unlocked = useMemo(() => (ach.data ?? []).filter((a) => a.unlockedOn && a.unlockedOn >= w.from && a.unlockedOn <= w.to).sort((a, b) => a.unlockedOn!.localeCompare(b.unlockedOn!) || a.id - b.id), [ach.data, w.from, w.to]);
  const range = `${dayShort(w.from)} to ${dayShort(w.to)}`;
  return (
    <section className="cal-wkcard" aria-label={`Week of ${range}`}>
      <header className="cal-day-h">
        <div>
          <h2>Week of {dayShort(w.from)}</h2>
          <p className="cal-day-sub">{range}</p>
        </div>
        <button type="button" className="ibtn2" aria-label="Close the week summary" title="Close" onClick={onClose}>
          <Icon icon={X} />
        </button>
      </header>
      <dl className="cal-wk-stats">
        <div>
          <dt>Time played</dt>
          <dd className="num">{w.minutes ? formatDuration(w.minutes) : "None"}</dd>
        </div>
        <div>
          <dt>Days played</dt>
          <dd className="num">{w.daysPlayed}</dd>
        </div>
        <div>
          <dt>Sessions</dt>
          <dd className="num">{w.sessions}</dd>
        </div>
        <div>
          <dt>Achievements</dt>
          <dd className="num">{unlocked.length}</dd>
        </div>
      </dl>
      {w.games.length ? (
        <ul className="cal-wk-games" aria-label="Games played this week">
          {w.games.map((g) => (
            <li key={g.gameId}>
              <button type="button" className="rowlink" onClick={() => drawer.open(g.gameId)}>{g.title}</button>
              <span className="num">{formatDuration(g.minutes)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="cal-day-sub">Nothing played this week.</p>
      )}
      {unlocked.length ? (
        <>
          <h3 className="cal-wk-h3">{pluralize(unlocked.length, "achievement")} unlocked</h3>
          <ul className="cal-wk-ach">
            {unlocked.slice(0, 8).map((a) => (
              <li key={a.id}>
                <Icon icon={AchievementsIcon} size={14} /> <span>{a.name}</span> <span className="sub">{titles.get(a.gameId) ?? ""}</span>
              </li>
            ))}
            {unlocked.length > 8 ? <li className="sub">and {unlocked.length - 8} more</li> : null}
          </ul>
        </>
      ) : null}
      <div>
        <Button onClick={onOpenWeek}>Open the week</Button>
      </div>
    </section>
  );
}

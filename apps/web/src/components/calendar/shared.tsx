import { formatDuration, playedWhen, seriesSlots, type PlayDay, type PlayDayGame } from "@gt/core";
import { useState } from "react";
import { Plus, Search } from "lucide-react";
import { useGame, usePlaying } from "../../lib/queries.ts";
import { dayLong, shortDur, todayLocal } from "../../lib/calendar.ts";
import { STATUS_HUE, STATUS_LABEL } from "../../lib/nav.ts";
import { useGameDrawer } from "../../router.tsx";
import { GamePicker } from "../achievements/GamePicker.tsx";
import { LogTimeDialog } from "../actions/LogTimeDialog.tsx";
import { StartAndLogDialog } from "../actions/StartAndLogDialog.tsx";
import { Dialog } from "../Dialog.tsx";
import { GameArt } from "../GameArt.tsx";
import { Menu } from "../Menu.tsx";
import { PlatformLabel } from "../platforms/PlatformIcon.tsx";
import { Button, Icon, Pill } from "../ui.tsx";
import "../../styles/achievements.css"; // the game picker's list

/** The slim art fields the calendar carries per game. */
export const artOf = (g: Pick<PlayDayGame, "gameId" | "title" | "artVersion" | "artKinds" | "artPrefs">) => ({ id: g.gameId, title: g.title, artVersion: g.artVersion, artKinds: g.artKinds as ("header" | "hero")[], artPrefs: g.artPrefs });

/** Fixed categorical order for the week chart: the same game keeps its colour for the whole week, whatever it played. */
export const SERIES = 8;
export const seriesIndex = (days: readonly Pick<PlayDay, "games">[]): Map<number, number> => seriesSlots(days.flatMap((d) => d.games.map((g) => g.gameId)), SERIES);

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** A day's one-line description for screen readers: "Thursday 17 December: 3h 20m, Hades, Celeste". */
export function dayLabel(date: string, day: PlayDay | undefined): string {
  if (!day) return `${dayLong(date)}: nothing played`;
  return `${dayLong(date)}: ${formatDuration(day.minutes)}, ${day.games.map((g) => g.title).join(", ")}`;
}

/** "Another game…": pick any game. One being played gets the time on its run; any other is started and logged. */
function LogOtherGame({ date, onClose }: { date: string; onClose: () => void }) {
  const [id, setId] = useState<number | null>(null);
  const detail = useGame(id).data;
  if (id !== null && detail) {
    const run = detail.game.status === "playing" ? detail.playthroughs.find((p) => p.active) : undefined;
    return run ? <LogTimeDialog playthroughId={run.id} title={detail.game.title} day={date} onClose={onClose} /> : <StartAndLogDialog game={detail.game} day={date} onClose={onClose} />;
  }
  return (
    <Dialog open onClose={onClose} title="Log time" sub={dayLong(date)} width={420} footer={<button type="button" className="btn" onClick={onClose}>Cancel</button>}>
      <div className="cal-pick">
        <GamePicker value={id} onChange={setId} autoFocus />
      </div>
    </Dialog>
  );
}

/** Log time on a chosen day. It asks which game first: one in progress, or any other. */
export function LogTimeButton({ date, extra = [], variant, label = "Log time" }: { date: string; extra?: { playthroughId: number; title: string }[]; variant?: "primary" | "secondary"; label?: string }) {
  const playing = usePlaying();
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [pick, setPick] = useState<{ playthroughId: number; title: string } | null>(null);
  const [other, setOther] = useState(false);
  const options = new Map<number, string>();
  for (const e of extra) options.set(e.playthroughId, e.title);
  for (const r of playing.data?.rows ?? []) if (!options.has(r.playthrough.id)) options.set(r.playthrough.id, r.game.title);
  const future = date > todayLocal();
  return (
    <>
      <Button variant={variant} icon={Plus} disabled={future} title={future ? "You can't log time on a day that hasn't happened yet." : undefined} aria-haspopup="menu" aria-expanded={open} onClick={(e) => { setAnchor(e.currentTarget); setOpen((o) => !o); }}>
        {label}
      </Button>
      <Menu anchor={anchor} open={open} onClose={() => setOpen(false)} label="Which game did you play?">
        {[...options].map(([playthroughId, title]) => (
          <button key={playthroughId} type="button" className="opt" role="menuitem" onClick={() => { setOpen(false); setPick({ playthroughId, title }); }}>
            {title}
          </button>
        ))}
        <button type="button" className="opt" role="menuitem" onClick={() => { setOpen(false); setOther(true); }}>
          <Icon icon={Search} /> Another game…
        </button>
      </Menu>
      {pick ? <LogTimeDialog playthroughId={pick.playthroughId} title={pick.title} day={date} onClose={() => setPick(null)} /> : null}
      {other ? <LogOtherGame date={date} onClose={() => { setOther(false); anchor?.focus(); }} /> : null}
    </>
  );
}

/** One game's row in a day: art, title, platform, status, time and where it came from, with its actions. */
export function DayGameRow({ g, date }: { g: PlayDayGame; date: string }) {
  const drawer = useGameDrawer();
  const [logging, setLogging] = useState(false);
  const when = playedWhen(g.entries);
  return (
    <li className="cal-game">
      <button type="button" className="cal-game-art" aria-label={`Open ${g.title}`} onClick={() => drawer.open(g.gameId)} tabIndex={-1}>
        <GameArt game={artOf(g)} w={92} />
      </button>
      <div className="cal-game-main">
        <button type="button" className="rowlink cal-game-title" title={g.title} onClick={() => drawer.open(g.gameId)}>
          {g.title}
        </button>
        <div className="cal-game-meta">
          {g.platform ? <PlatformLabel name={g.platform} /> : null}
          <Pill hue={STATUS_HUE[g.status]}>{STATUS_LABEL[g.status]}</Pill>
        </div>
        <div className="cal-game-src">
          {g.steamMin > 0 ? <span className="src-tag steam">Steam {shortDur(g.steamMin)}</span> : null}
          {g.otherMin > 0 ? <span className="src-tag tracked">Tracked {shortDur(g.otherMin)}</span> : null}
          {g.manualMin > 0 ? <span className="src-tag manual">Logged {shortDur(g.manualMin)}</span> : null}
          {when ? <span><span className="sr-only">Time of day: </span>{when}</span> : null}
        </div>
      </div>
      <div className="cal-game-time">
        <span className="cal-big" aria-label={formatDuration(g.minutes)}>{shortDur(g.minutes)}</span>
        <span className="cal-game-act">
          <Button onClick={() => drawer.open(g.gameId)}>Open details</Button>
          <Button disabled={date > todayLocal()} onClick={() => setLogging(true)}>Log time</Button>
        </span>
      </div>
      {logging ? <LogTimeDialog playthroughId={g.playthroughId} title={g.title} day={date} onClose={() => setLogging(false)} /> : null}
    </li>
  );
}

/** What was played on one day. Shared by the side panel, the phone sheet under the grid and the Day view. */
export function DayDetail({ date, day, loading }: { date: string; day: PlayDay | undefined; loading?: boolean }) {
  const future = date > todayLocal();
  return (
    <section className="cal-day" aria-label={dayLong(date, true)} aria-busy={loading}>
      <header className="cal-day-h">
        <div>
          <h2>{dayLong(date)}</h2>
          <p className="cal-day-sub">{day ? `${formatDuration(day.minutes)} across ${plural(day.games.length, "game", "games")}` : future ? "This day hasn't happened yet." : `Nothing played on ${dayLong(date)}.`}</p>
        </div>
        <LogTimeButton date={date} extra={day?.games.map((g) => ({ playthroughId: g.playthroughId, title: g.title }))} />
      </header>
      {day ? (
        <ul className="cal-games">
          {day.games.map((g) => (
            <DayGameRow key={g.gameId} g={g} date={date} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

import { Pencil } from "lucide-react";
import { useMemo, useState, type MouseEvent } from "react";
import { formatDuration, pluralize, runLengthText, withText } from "@gt/core";
import { initials, pickArt } from "../../../lib/art.ts";
import { shortDate } from "../../../lib/dates.ts";
import { usePinned } from "../../../lib/pin.ts";
import { sessionsFrom } from "../../../lib/prefetch.ts";
import { useSessions, useSettings } from "../../../lib/queries.ts";
import { useEnrichSources } from "../../../lib/sources.ts";
import { storyText } from "../../../lib/story.ts";
import { useGameDrawer } from "../../../router.tsx";
import { LogTimeDialog } from "../../actions/LogTimeDialog.tsx";
import { steamSynced } from "../../dashboard/leftOff.ts";
import { agoWords } from "../../dashboard/rhythm.ts";
import { useEditGame } from "../../editor/store.ts";
import { useFacts } from "../../playing/facts.tsx";
import { quietNote, type PlayingItem } from "../../playing/parts.tsx";
import type { LayoutProps } from "../../playing/PlayLayouts.tsx";
import { SelMark } from "../../playing/select.tsx";
import { Icon } from "../../ui.tsx";
import { useArtImages } from "../../artImages.tsx";
import { wideKind } from "../../wrapped/mood.ts";
import { gameDays, paceLine } from "./lib.ts";
import { Roll } from "./Roll.tsx";
import { tintVar, useTint } from "./useTint.ts";
import { StartIcon, TimeIcon } from "../../icons/OwnIcon.tsx";
import "./parts.css";
import "./screens.css";
import { SyncedMark } from "../../steam/SyncSteam.tsx";

/* Now playing as a screen per game: art, what is left, when it would be done, and the last four weeks. */

type Sessions = Parameters<typeof gameDays>[0];
type Props = Pick<LayoutProps, "active" | "held" | "today" | "showProgress" | "select">;

export default function PlayScreens({ active, held, today, showProgress, select }: Props) {
  const pinned = usePinned();
  const sessions = useSessions({ from: sessionsFrom(today) }).data;
  // The pinned game gets the wide screen; otherwise the first in the chosen order. A screen left alone on a row is wide too.
  const ordered = [...active.filter((i) => i.row.gameId === pinned), ...active.filter((i) => i.row.gameId !== pinned)];
  const screen = (item: PlayingItem, wide: boolean) => (
    <PlayScreen key={item.row.playthroughId} item={item} wide={wide} pinned={item.row.gameId === pinned} sessions={sessions} today={today} showProgress={showProgress} select={select} />
  );
  return (
    <div className="hh-screens" role="group" aria-label="Games on the go">
      {ordered.map((item, i) => screen(item, i === 0 || (i === ordered.length - 1 && i % 2 === 1)))}
      {held.length ? <h2 className="hh-screens-hold">On hold</h2> : null}
      {held.map((item, i) => screen(item, i === held.length - 1 && i % 2 === 0))}
    </div>
  );
}

/** The game's own menu (the same one a right-click gives), under the button. */
function openMenu(e: MouseEvent<HTMLButtonElement>) {
  const b = e.currentTarget.getBoundingClientRect();
  e.currentTarget.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: b.left, clientY: b.bottom }));
}

function PlayScreen({ item, wide, pinned, sessions, today, showProgress, select }: { item: PlayingItem; wide: boolean; pinned: boolean; sessions: Sessions | undefined; today: string; showProgress: boolean; select: Props["select"] }) {
  const { row: r, game: g, playthrough: pt } = item;
  const drawer = useGameDrawer();
  const edit = useEditGame();
  const f = useFacts(item);
  const tint = useTint(g);
  const settings = useSettings().data;
  const sources = useEnrichSources();
  const [logging, setLogging] = useState(false);
  const art = useArtImages(g, pickArt(g, "wide", { kind: wideKind(g) }), { lazy: !wide });
  const synced = steamSynced({ source: r.playedSource, game: g, mode: settings?.steam.playtimeSync, configured: !!sources.data?.steam });
  const tape = useMemo(() => gameDays(sessions ?? [], r.gameId, today), [sessions, r.gameId, today]);
  const most = Math.max(1, ...tape.days.map((d) => d.minutes));
  const target = !g.ongoing && showProgress ? r.targetMin : null;
  const pct = target ? Math.round((r.playedMin / target) * 100) : null;
  const left = target != null && r.hoursLeftMin != null ? r.hoursLeftMin : null;
  const length = showProgress ? null : runLengthText(pt, { ...g, hltbExtraMin: f.extra });
  const meta = [
    [r.platform, r.currentArea].filter(Boolean).join(", "),
    r.startedOn ? `Started ${shortDate(r.startedOn, today)}` : null,
    r.lastPlayedOn ? `Last played ${agoWords(r.lastPlayedOn, today).toLowerCase()}` : "Not played yet",
  ].filter(Boolean).join(". ");
  const tags = [pinned ? "Pinned" : null, pt.name || null, g.ongoing ? "Ongoing" : null, r.onHold ? "On hold" : null].filter(Boolean);
  const quiet = quietNote(r, g.ongoing);
  const choosing = select?.on ? select : null;
  const picked = !!choosing?.has(r.gameId);
  return (
    <article className={`hh-play pn${wide ? " wide" : ""}${picked ? " picked" : ""}`} style={tintVar(tint)} data-game-id={r.gameId} data-pt={r.playthroughId} aria-label={r.title}>
      <div className="hh-screen hh-play-screen" inert={!!choosing}>
        <div className="hh-play-art">
          {art.images ?? <span className="hh-noart" aria-hidden="true">{initials(r.title)}</span>}
        </div>
        <div className="hh-play-body">
          {tags.length ? <p className="hh-play-tags">{tags.map((t) => <span key={t}>{t}</span>)}</p> : null}
          <h2><button type="button" onClick={() => drawer.open(r.gameId)}>{r.title}</button></h2>
          <p className="hh-sub">{meta}.</p>
          {pt.playedWith?.length ? <p className="hh-sub">{withText(pt.playedWith)}.</p> : null}
          <p className="hh-play-big">
            <b><Roll value={formatDuration(left ?? r.playedMin)} /></b>
            <span>{left != null ? "left" : "played"}</span>
            {pt.storyMin != null ? <span>{storyText(pt.storyMin)}</span> : null}
            {target != null ? <span className="of">{formatDuration(r.playedMin)} of {formatDuration(target)}</span> : null}
          </p>
          {pct !== null ? (
            <div className="hh-meter" role="progressbar" aria-label={`Progress on ${r.title}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, pct)} aria-valuetext={`${pct}%`}>
              <span style={{ width: `${Math.min(100, pct)}%` }} />
            </div>
          ) : null}
          {showProgress ? <p className="hh-pace">{paceLine(r, g.ongoing, today)}</p> : length ? <p className="hh-pace">{length}.</p> : null}
          <div className="hh-month-tape" aria-hidden="true">
            {tape.days.map((d) => <i key={d.date} title={`${shortDate(d.date, today)}: ${d.minutes ? formatDuration(d.minutes) : "nothing"}`}>{d.minutes ? <b style={{ height: `${Math.max(14, (d.minutes / most) * 100)}%` }} /> : null}</i>)}
          </div>
          <p className="hh-play-line">{sessions ? (tape.played ? `${pluralize(tape.played, "day")} played in the last four weeks` : "Not played in the last four weeks") : "\u00a0"}</p>
          {f.ach ? <p className="hh-play-line">{f.ach.done} of {pluralize(f.ach.total, "achievement")}</p> : null}
          {quiet ? <p className="hh-play-line quiet">{quiet}</p> : null}
          {f.notes ? <p className="hh-play-note" title={f.notes}>{f.notes}</p> : null}
        </div>
      </div>
      <div className="hh-play-keys" inert={!!choosing}>
        {synced ? (
          <p className="hh-play-synced"><SyncedMark game={g} /> Synced from Steam</p>
        ) : (
          <button type="button" className="btn primary" onClick={() => setLogging(true)}><Icon icon={TimeIcon} small /> Log time</button>
        )}
        {g.steamAppId ? <a className="btn" href={`steam://run/${g.steamAppId}`}><Icon icon={StartIcon} small /> Play on Steam</a> : null}
        <button type="button" className="btn" onClick={() => edit(r.gameId, "play")}><Icon icon={Pencil} /> Edit</button>
        <button type="button" className="btn" onClick={() => drawer.open(r.gameId)}>Details</button>
        <button type="button" className="btn hh-play-more" aria-label={`More actions for ${r.title}`} aria-haspopup="menu" onClick={openMenu}><span className="kdots" aria-hidden="true" /></button>
      </div>
      {choosing ? (
        <button type="button" className="hh-play-pick" aria-pressed={picked} aria-label={`Select ${r.title}`} onClick={() => choosing.toggle(r.gameId)}>
          <SelMark picked={picked} />
        </button>
      ) : null}
      {logging ? <LogTimeDialog playthroughId={pt.id} title={r.title} onClose={() => setLogging(false)} /> : null}
    </article>
  );
}

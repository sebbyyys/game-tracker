import { Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { formatDuration, runLength, withText } from "@gt/core";
import { initials, pickArt } from "../../../lib/art.ts";
import { useSettings } from "../../../lib/queries.ts";
import { useEnrichSources } from "../../../lib/sources.ts";
import { useGameDrawer } from "../../../router.tsx";
import { LogTimeDialog } from "../../actions/LogTimeDialog.tsx";
import { steamSynced } from "../../dashboard/leftOff.ts";
import { agoWords } from "../../dashboard/rhythm.ts";
import { useGameSwitch, useSwitchKeys } from "../../dashboard/useGameSwitch.ts";
import { GameArt } from "../../GameArt.tsx";
import { useShowProgress, type PlayingItem } from "../../playing/parts.tsx";
import { openAddGame } from "../../editor/store.ts";
import { useNothingToPick } from "../../playing/NothingOn.tsx";
import { Icon, Skel } from "../../ui.tsx";
import { useArtImages } from "../../artImages.tsx";
import { wideKind } from "../../wrapped/mood.ts";
import { paceLine } from "./lib.ts";
import { Roll } from "./Roll.tsx";
import { tintVar, useTint } from "./useTint.ts";
import { TimeIcon } from "../../icons/OwnIcon.tsx";
import { SyncedMark } from "../../steam/SyncSteam.tsx";

/**
 * The top of the dashboard: the game on the go on a dark screen, the other games as cartridges under it (keys 1 to 5),
 * and `side` (Where you left off) at the right. Time is logged from `side`; the screen only offers it when that is hidden.
 */
export function Deck({ today, side, keys, hasLeftOff }: { today: string; side: ReactNode; keys: boolean; hasLeftOff: boolean }) {
  const { loading, day, hero, choices, choose } = useGameSwitch(today);
  const said = useSwitchKeys(keys ? choices : [], choose);
  const nothingToPick = useNothingToPick();
  return (
    <div className={`hh-deck${side ? "" : " alone"}`}>
      <div className="hh-deck-main">
        {loading ? (
          <div className="hh-screen hh-now" aria-busy="true"><Skel h={260} r={12} /></div>
        ) : hero ? (
          <Screen key={hero.playthrough.id} item={hero} today={day} logHere={!hasLeftOff} />
        ) : (
          <div className="hh-screen hh-now hh-empty">
            <div className="hh-now-body">
              <p>Nothing is in the slot. {nothingToPick ? "Add a game to fill it." : "Start a game from the backlog."}</p>
              {nothingToPick ? (
                <button type="button" className="btn primary" onClick={() => openAddGame({ status: "playing" })}>Add a game</button>
              ) : (
                <Link to="/backlog" className="btn primary">Open the backlog</Link>
              )}
            </div>
          </div>
        )}
        {choices.length > 1 ? (
          <div className="hh-slots" role="group" aria-label="Choose the game on the dashboard">
            {choices.map((c, n) => (
              <Slot key={c.row.gameId} item={c} n={n + 1} pressed={c.row.gameId === hero?.row.gameId} onChoose={choose} />
            ))}
            <span className="vh" role="status">{said}</span>
          </div>
        ) : null}
      </div>
      {side ? <div className="hh-deck-side">{side}</div> : null}
    </div>
  );
}

function Slot({ item: { row: r, game: g }, n, pressed, onChoose }: { item: PlayingItem; n: number; pressed: boolean; onChoose: (id: number) => void }) {
  const tint = useTint(g);
  const showProgress = useShowProgress();
  const foot = g.ongoing ? "Ongoing" : showProgress && r.hoursLeftMin != null ? `${formatDuration(r.hoursLeftMin)} left` : `${formatDuration(r.playedMin)} played`;
  return (
    <button type="button" className="hh-cart hh-slot" style={tintVar(tint)} data-game-id={r.gameId} title={r.title} aria-pressed={pressed} aria-keyshortcuts={String(n)} onClick={() => onChoose(r.gameId)}>
      <span className="hh-grip" aria-hidden="true" />
      <span className="hh-label"><GameArt game={g} /></span>
      <span className="hh-slot-foot">
        <span>{foot}</span>
        <kbd aria-hidden="true">{n}</kbd>
      </span>
      <span className="vh">, {r.title}</span>
    </button>
  );
}

const OF_WORDS = { Main: "Of main story", "Main+Extra": "Of main and extras", "100%": "Of 100% time" } as const;
const LENGTH_WORDS = { "main story": "Main story", "with extras": "With extras", "100%": "100% time" } as const;

function Screen({ item, today, logHere }: { item: PlayingItem; today: string; logHere: boolean }) {
  const { row: r, game: g, playthrough: pt } = item;
  const drawer = useGameDrawer();
  const tint = useTint(g);
  const settings = useSettings().data;
  const sources = useEnrichSources();
  const showProgress = useShowProgress();
  const [logging, setLogging] = useState(false);
  const art = useArtImages(g, pickArt(g, "wide", { kind: wideKind(g) }), { className: "hh-screen-art", lazy: false });
  const pct = showProgress && !g.ongoing && r.targetMin ? Math.round((r.playedMin / r.targetMin) * 100) : null;
  const length = showProgress ? null : runLength(pt, g);
  const where = [r.platform, r.currentArea].filter(Boolean).join(", ");
  const last = r.lastPlayedOn ? `Last played ${agoWords(r.lastPlayedOn, today).toLowerCase()}.` : "Not played yet.";
  const synced = steamSynced({ source: r.playedSource, game: g, mode: settings?.steam.playtimeSync, configured: !!sources.data?.steam });
  return (
    <section className="hh-screen hh-now" style={tintVar(tint)} aria-labelledby="hh-now-h" data-game-id={r.gameId}>
      {art.images ?? <span className="hh-screen-art hh-noart" aria-hidden="true">{initials(r.title)}</span>}
      <div className="hh-now-body">
        {pt.name ? <p className="hh-run">{pt.name}</p> : null}
        <h2 id="hh-now-h"><button type="button" title={r.title} onClick={() => drawer.open(r.gameId)}>{r.title}</button></h2>
        <p className="hh-sub">{where ? `${where}. ` : ""}{last}</p>
        {pt.playedWith?.length ? <p className="hh-sub">{withText(pt.playedWith)}.</p> : null}
        <dl className="hh-readouts">
          <div><dt>Played</dt><dd><Roll value={formatDuration(r.playedMin)} /></dd></div>
          {pt.storyMin != null ? <div><dt>Story</dt><dd><Roll value={formatDuration(pt.storyMin)} /></dd></div> : null}
          {showProgress && pct !== null && r.hoursLeftMin != null ? <div><dt>Left</dt><dd><Roll value={formatDuration(r.hoursLeftMin)} /></dd></div> : null}
          {pct !== null ? <div><dt>{OF_WORDS[r.target ?? "Main"]}</dt><dd><Roll value={`${pct}%`} /></dd></div> : null}
          {length ? <div><dt>{LENGTH_WORDS[length.of]}</dt><dd><Roll value={formatDuration(length.min)} /></dd></div> : null}
        </dl>
        {pct !== null ? (
          <div className="hh-meter" role="progressbar" aria-label={`Progress on ${r.title}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, pct)} aria-valuetext={`${pct}%`}>
            <span style={{ width: `${Math.min(100, pct)}%` }} />
          </div>
        ) : null}
        {showProgress ? <p className="hh-pace">{paceLine(r, g.ongoing, today)}</p> : null}
        {logHere ? (
          synced ? (
            <p className="hh-synced"><SyncedMark game={g} /> Synced from Steam</p>
          ) : (
            <button type="button" className="btn primary hh-log" onClick={() => setLogging(true)}><Icon icon={TimeIcon} small /> Log time</button>
          )
        ) : null}
      </div>
      {logging ? <LogTimeDialog playthroughId={pt.id} title={r.title} onClose={() => setLogging(false)} /> : null}
    </section>
  );
}

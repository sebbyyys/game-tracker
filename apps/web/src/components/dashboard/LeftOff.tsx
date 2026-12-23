import { useState } from "react";
import { formatDuration, formatPercent } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import { useAchievements, useSessions, useSettings } from "../../lib/queries.ts";
import { useEnrichSources } from "../../lib/sources.ts";
import { useGameDrawer } from "../../router.tsx";
import { LogTimeDialog } from "../actions/LogTimeDialog.tsx";
import { AchIcon } from "../achievements/AchIcon.tsx";
import { HIDDEN_BY_STEAM } from "../achievements/achOne.ts";
import { TextCommit } from "../playing/fields.tsx";
import type { PlayingItem } from "../playing/parts.tsx";
import { useArtTint } from "../playing/useArtTint.ts";
import { EmptyState, Icon, Skel } from "../ui.tsx";
import { lastSession, nextAchievement, steamSynced } from "./leftOff.ts";
import { agoWords } from "./rhythm.ts";
import { useGameSwitch } from "./useGameSwitch.ts";
import { NextGameLink } from "../playing/NothingOn.tsx";
import { AchievementsIcon, TimeIcon } from "../icons/OwnIcon.tsx";
import "../../styles/leftoff.css";
import { SyncedMark } from "../steam/SyncSteam.tsx";

const FAILED = "That didn't save. Check the message above and try again.";

/**
 * "Where you left off" for the dashboard's game (the same one as the hero): area and note edited in place, the last
 * session, the next achievement and one way to log time. The timer is not here; it is on the game's right-click or
 * long-press menu, which works anywhere on this panel.
 */
export function LeftOff({ today, act = true }: { today: string; /** False where another block on the page already offers Log time. */ act?: boolean }) {
  const { loading, day, hero } = useGameSwitch(today);
  const drawer = useGameDrawer();
  const tint = useArtTint(hero?.game);
  return (
    <section className="pn lo" aria-labelledby="lo-h" aria-busy={loading} data-game-id={hero?.row.gameId} {...tint}>
      <div className="ph">
        <h2 id="lo-h">Where you left off</h2>
        {hero ? <button type="button" className="rowlink lo-game" onClick={() => drawer.open(hero.row.gameId)}>{hero.row.title}</button> : null}
      </div>
      {loading ? <Skel h={180} r={12} /> : hero ? <LeftOffBody key={hero.playthrough.id} item={hero} today={day} act={act} /> : (
        <EmptyState row title="Nothing on the go."><NextGameLink /></EmptyState>
      )}
    </section>
  );
}

export function LeftOffBody({ item, today, act = true }: { item: PlayingItem; today: string; act?: boolean }) {
  const { row: r, game: g, playthrough: pt } = item;
  const { run } = useRunAction();
  const sessions = useSessions({ gameId: r.gameId });
  const achievements = useAchievements(r.gameId);
  const settings = useSettings().data;
  const sources = useEnrichSources();
  const [logging, setLogging] = useState(false);
  const save = async (patch: Record<string, unknown>, message: string) => ((await run(() => actions.updatePlaythrough(pt.id, patch), message)) ? null : FAILED);
  const last = sessions.data ? lastSession(sessions.data, r.lastPlayedOn) : undefined;
  const next = achievements.data ? nextAchievement(achievements.data) : undefined;
  const synced = steamSynced({ source: r.playedSource, game: g, mode: settings?.steam.playtimeSync, configured: !!sources.data?.steam });
  return (
    <div className="lo-grid">
      <div className="lo-notes">
        <TextCommit label="Area" value={r.currentArea ?? ""} placeholder="Where are you?" onSave={(v) => save({ currentArea: v }, `Updated the area for ${r.title}.`)} />
        <TextCommit label="Note" value={pt.notes ?? ""} multiline placeholder="What's next?" onSave={(v) => save({ notes: v }, `Updated the notes for ${r.title}.`)} />
      </div>
      <div className="lo-side">
        <div>
          <h3>Last session</h3>
          {last === undefined ? <Skel h={20} /> : last ? (
            <p>{agoWords(last.on, today)}{last.minutes != null ? <span className="num">, {formatDuration(last.minutes)}</span> : null}</p>
          ) : <p className="lo-none">Nothing logged for this game yet.</p>}
        </div>
        <div>
          <h3>Next achievement</h3>
          {next === undefined ? <Skel h={40} /> : next.kind === "next" ? (
            <div className="lo-ach">
              {next.a.hasIcon ? <AchIcon a={next.a} /> : <span className="lo-ico" aria-hidden="true"><Icon icon={AchievementsIcon} /></span>}
              <div>
                <p><b>{next.a.name}</b></p>
                <p className="lo-why">
                  {next.going ? "You're going for this" : next.a.rarityPct != null ? "Easiest left" : "Still locked"}
                  {next.a.rarityPct != null ? `, ${formatPercent(next.a.rarityPct / 100, 1)} of players have it` : ""}
                </p>
                {next.a.hidden ? <p className="lo-why">{HIDDEN_BY_STEAM}</p> : next.a.description ? <p>{next.a.description}</p> : null}
              </div>
            </div>
          ) : (
            <p className="lo-none">
              {next.kind === "done" ? "Every achievement is unlocked." : next.kind === "hidden" ? `Only hidden achievements are left (${next.left}).` : "No achievements for this game here."}
            </p>
          )}
        </div>
        {act ? (
          <div className="lo-act">
            {synced ? (
              <p className="lo-synced"><SyncedMark game={g} /> Synced from Steam</p>
            ) : (
              <button type="button" className="btn primary" onClick={() => setLogging(true)}><Icon icon={TimeIcon} small /> Log time</button>
            )}
          </div>
        ) : null}
      </div>
      {logging ? <LogTimeDialog playthroughId={pt.id} title={r.title} onClose={() => setLogging(false)} /> : null}
    </div>
  );
}

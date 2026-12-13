import { ExternalLink } from "lucide-react";
import { formatDuration, formatPercent, formatRatio } from "@gt/core";
import { STATUS_HUE } from "../../lib/nav.ts";
import { useSettings } from "../../lib/queries.ts";
import { LengthLabel, PriorityLabel, backloggdUrl, hltbUrl } from "../backlog/shared.tsx";
import { Icon, Stars, Warn } from "../ui.tsx";
import { Tile, niceDate, type DrawerData } from "./shared.tsx";

const dash = <span className="dash">—</span>;
const fmt = (m: number | null | undefined) => (m == null ? dash : formatDuration(m));

export function OverviewTab({ d }: { d: DrawerData }) {
  const settings = useSettings();
  const { game, backlog, playing, completed } = d;
  const status = game.status;
  const played = status === "playing" ? (playing?.row.playedMin ?? null) : status === "completed" ? (completed?.row?.playedMin ?? d.latest?.playedMin ?? null) : null;

  return (
    <div className="dw-sec">
      <dl className="dw-tiles">
        {status === "backlog" && (
          <>
            <Tile
              label="Pick rank"
              sub={backlog?.pickRank == null ? (game.owned ? "No priority yet" : "Wishlist, not ranked") : d.pickTies > 1 ? `Tied with ${d.pickTies - 1} other${d.pickTies === 2 ? "" : "s"}` : undefined}
            >
              {backlog?.pickRank == null ? dash : `${d.pickTies > 1 ? "=" : "#"}${backlog.pickRank}`}
            </Tile>
            <Tile label="Pick score">{backlog?.pickScore ?? dash}</Tile>
            <Tile label="Length">
              <LengthLabel settings={settings.data} bucket={backlog?.lengthBucket ?? null} />
            </Tile>
            <Tile label="Priority">
              <PriorityLabel priority={game.priority} />
            </Tile>
            <Tile label="Main story">{fmt(game.hltbMainMin)}</Tile>
            <Tile label="Main + extra">{fmt(game.hltbExtraMin)}</Tile>
            <Tile label="100%">{fmt(game.hltb100Min)}</Tile>
            <Tile label="100% ÷ main">{formatRatio(backlog?.completionistRatio)}</Tile>
            <Tile label="Age">{backlog?.releaseAge == null ? dash : `${backlog.releaseAge} years`}</Tile>
          </>
        )}
        {status === "playing" && playing && (
          <>
            <Tile label="Progress" sub={`to ${playing.row.target}`}>
              {formatPercent(playing.row.progress)}
            </Tile>
            <Tile label="Played">{fmt(playing.row.playedMin)}</Tile>
            <Tile label="Hours left">{fmt(playing.row.hoursLeftMin)}</Tile>
            <Tile label="Days active">{playing.row.daysActive ?? dash}</Tile>
            <Tile label="Pace" sub="per week">
              {fmt(playing.row.paceMinPerWeek)}
            </Tile>
            <Tile label="Estimated finish">{niceDate(playing.row.estFinish)}</Tile>
            <Tile label="Last played" sub={playing.row.stale ? <Warn>{playing.row.daysSincePlayed == null ? "Not played yet" : `Not played for ${playing.row.daysSincePlayed} days`}</Warn> : undefined}>
              {niceDate(playing.row.lastPlayedOn)}
            </Tile>
            <Tile label="Target">{playing.row.target}</Tile>
          </>
        )}
        {status === "completed" && (
          <>
            <Tile label="Completed on" sub={completed?.row ? `${completed.row.daysAgo} days ago` : undefined}>
              {niceDate(d.latest?.completedOn)}
            </Tile>
            <Tile label="Played">{fmt(played)}</Tile>
            <Tile label="Pace vs HLTB" sub={completed?.row?.paceFlag ? (completed.row.paceFlag === "slow" ? "Slower than HLTB main" : "Faster than HLTB main") : undefined}>
              {formatRatio(completed?.row?.paceVsHltb)}
            </Tile>
            <Tile label="Score" sub={completed?.row?.ratingLabel ?? undefined}>
              {d.latest?.score == null ? (
                dash
              ) : (
                <>
                  {d.latest.score}
                  <small>/10</small> <Stars value={completed?.row?.stars} />
                </>
              )}
            </Tile>
            <Tile label="Recommend">{d.latest?.recommend ?? dash}</Tile>
            <Tile label="100%">{d.latest?.hundredPercent == null ? dash : d.latest.hundredPercent ? "Yes" : "No"}</Tile>
            <Tile label="Achievements">{completed?.row?.achievementsLabel ?? dash}</Tile>
            <Tile label="Released">{game.releaseYear ?? dash}</Tile>
          </>
        )}
      </dl>

      <section aria-labelledby="dw-hltb">
        <h3 id="dw-hltb" className="dw-h3">
          How long to beat
        </h3>
        <HltbBars game={d.game} played={played} hue={STATUS_HUE[status]} />
      </section>

      <section aria-labelledby="dw-links">
        <h3 id="dw-links" className="dw-h3">
          Links
        </h3>
        <div className="dw-links">
          <ExtLink href={backloggdUrl(game.title, game.backloggdUrl)} stored={!!game.backloggdUrl}>
            Backloggd
          </ExtLink>
          <ExtLink href={hltbUrl(game.title, game.hltbUrl)} stored={!!game.hltbUrl}>
            HowLongToBeat
          </ExtLink>
        </div>
        <p className="dw-note">Opens in a new tab. Without a saved link, the button searches the site.</p>
      </section>

      {game.notes ? (
        <section aria-labelledby="dw-notes">
          <h3 id="dw-notes" className="dw-h3">
            Notes
          </h3>
          <p className="dw-prose">{game.notes}</p>
        </section>
      ) : null}
      {game.genre ? <p className="dw-note">Genre: {game.genre}</p> : null}
    </div>
  );
}

function ExtLink({ href, stored, children }: { href: string; stored: boolean; children: React.ReactNode }) {
  return (
    <a className="btn" href={href} target="_blank" rel="noreferrer noopener">
      {children}
      <Icon icon={ExternalLink} />
      <span className="muted">{stored ? "saved link" : "search"}</span>
    </a>
  );
}

function HltbBars({ game, played, hue }: { game: DrawerData["game"]; played: number | null; hue: string }) {
  const bars: [string, number | null][] = [
    ["Main", game.hltbMainMin],
    ["Main + extra", game.hltbExtraMin],
    ["100%", game.hltb100Min],
  ];
  const max = Math.max(1, ...bars.map(([, v]) => v ?? 0), played ?? 0);
  if (bars.every(([, v]) => v == null)) return <p className="dw-note">No times yet. Add them on the Details tab.</p>;
  return (
    <div className="hb" style={{ ["--c" as string]: `var(--h-${hue})` }}>
      {bars.map(([label, v]) => (
        <div className="hb-row" key={label}>
          <span className="hb-l">{label}</span>
          <div className="hb-track" role="img" aria-label={`${label}: ${formatDuration(v)}${played != null ? `, you played ${formatDuration(played)}` : ""}`}>
            {v != null ? <i style={{ width: `${(v / max) * 100}%` }} /> : null}
            {played != null && played > 0 ? <b style={{ left: `${Math.min(100, (played / max) * 100)}%` }} /> : null}
          </div>
          <span className="hb-v num">{v == null ? "—" : formatDuration(v)}</span>
        </div>
      ))}
      {played != null && played > 0 ? (
        <p className="dw-note hb-key">
          <b aria-hidden="true" /> Your time: {formatDuration(played)}
        </p>
      ) : null}
    </div>
  );
}

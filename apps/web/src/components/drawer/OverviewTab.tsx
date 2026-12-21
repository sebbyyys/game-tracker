import { ExternalLink } from "lucide-react";
import { useMemo } from "react";
import { buildRuns, earlierScoredRuns, formatDuration, formatPercent, formatRatio, pluralize } from "@gt/core";
import { STATUS_HUE } from "../../lib/nav.ts";
import { useSettings } from "../../lib/queries.ts";
import { pickTip } from "../../lib/pickTip.ts";
import { LengthLabel, PriorityLabel, backloggdUrl, hltbUrl } from "../backlog/shared.tsx";
import { Icon, Stars, Warn } from "../ui.tsx";
import { PriceBlock } from "../wishlist/PriceBlock.tsx";
import { Fact, Key, niceDate, type DrawerData } from "./shared.tsx";
import { SourceFacts } from "./SourceFacts.tsx";
import "../../styles/runs.css";
import { OngoingHint } from "./OngoingField.tsx";

const dash = <span className="dash">—</span>;
const fmt = (m: number | null | undefined) => (m == null ? dash : formatDuration(m));

export function OverviewTab({ d }: { d: DrawerData }) {
  const settings = useSettings();
  const { game, backlog, playing, completed } = d;
  const status = game.status;
  const earlier = useMemo(() => earlierScoredRuns(buildRuns(d.game, d.detail.playthroughs, d.detail.completions)), [d.game, d.detail.playthroughs, d.detail.completions]);
  const totalNote = playing && playing.row.totalMin > playing.row.playedMin ? `${formatDuration(playing.row.totalMin)} total` : undefined;
  const played = status === "playing" ? (playing?.row.playedMin ?? null) : status === "completed" ? (completed?.row?.playedMin ?? d.latest?.playedMin ?? null) : null;

  return (
    <div className="dw-sec">
      <OngoingHint game={game} />
      {status === "backlog" && (
        <>
          <dl className="dw-keys">
            <Key
              hero
              label="Pick rank"
              title={backlog ? pickTip({ game, row: backlog }, d.pickTies, settings.data?.priorityPoints) : undefined}
              sub={game.ongoing ? "Ongoing, not ranked" : backlog?.pickRank == null ? (game.owned ? "No priority yet" : "Wishlist, not ranked") : d.pickTies > 1 ? `Tied with ${d.pickTies - 1} other${d.pickTies === 2 ? "" : "s"}` : undefined}
            >
              {backlog?.pickRank == null ? dash : `${d.pickTies > 1 ? "=" : "#"}${backlog.pickRank}`}
            </Key>
            <Key label="Main story">{fmt(game.hltbMainMin)}</Key>
            <Key label="Length">
              <LengthLabel settings={settings.data} bucket={backlog?.lengthBucket ?? null} />
            </Key>
          </dl>
          <dl className="dw-facts">
            <Fact label="Pick score">{backlog?.pickScore ?? dash}</Fact>
            <Fact label="Priority">
              <PriorityLabel priority={game.priority} />
            </Fact>
            <Fact label="Main + extra">{fmt(game.hltbExtraMin)}</Fact>
            <Fact label="100%">{fmt(game.hltb100Min)}</Fact>
            <Fact label="100% ÷ main">{formatRatio(backlog?.completionistRatio)}</Fact>
            <Fact label="Age">{backlog?.releaseAge == null ? dash : pluralize(backlog.releaseAge, "year")}</Fact>
            <Fact label="Added">{niceDate(game.addedOn)}</Fact>
          </dl>
        </>
      )}
      {status === "playing" && playing && !game.ongoing && (
        <>
          <dl className="dw-keys">
            <Key hero label="Progress" sub={`to ${playing.row.target}`}>
              {formatPercent(playing.row.progress)}
            </Key>
            <Key label="Played" sub={totalNote}>
              {fmt(playing.row.playedMin)}
            </Key>
            <Key label="Hours left">{fmt(playing.row.hoursLeftMin)}</Key>
          </dl>
          <div className="dw-prog" role="img" aria-label={`Progress to ${playing.row.target}: ${formatPercent(playing.row.progress)}`}>
            <i className="grow-x" style={{ ["--p" as string]: Math.min(1, Math.max(0, playing.row.progress ?? 0)) }} />
          </div>
          <dl className="dw-facts">
            <Fact label="Target">{playing.row.target}</Fact>
            <Fact label="Started">{niceDate(d.playing?.playthrough.startedOn)}</Fact>
            <Fact label="Days active">{playing.row.daysActive ?? dash}</Fact>
            <Fact label="Pace per week">{fmt(playing.row.paceMinPerWeek)}</Fact>
            <Fact label="Estimated finish" sub={playing.row.onHold ? "On hold" : undefined}>
              {playing.row.onHold ? dash : niceDate(playing.row.estFinish)}
            </Fact>
            <Fact label="Last played" sub={playing.row.stale ? <Warn>{playing.row.daysSincePlayed == null ? "Not played yet" : `Not played for ${pluralize(playing.row.daysSincePlayed, "day")}`}</Warn> : undefined}>
              {niceDate(playing.row.lastPlayedOn)}
            </Fact>
          </dl>
        </>
      )}
      {status === "playing" && playing && game.ongoing && (
        <>
          <dl className="dw-keys">
            <Key hero label="Played" sub={totalNote ?? "Ongoing, no end"}>
              {fmt(playing.row.playedMin)}
            </Key>
            <Key label="Days active">{playing.row.daysActive ?? dash}</Key>
            <Key label="Pace per week">{fmt(playing.row.paceMinPerWeek)}</Key>
          </dl>
          <dl className="dw-facts">
            <Fact label="Started">{niceDate(d.playing?.playthrough.startedOn)}</Fact>
            <Fact label="Last played">{niceDate(playing.row.lastPlayedOn)}</Fact>
          </dl>
        </>
      )}
      {status === "completed" && (
        <>
          <dl className="dw-keys">
            <Key
              hero
              label="Score"
              sub={
                completed?.row?.ratingLabel || earlier.length ? (
                  <>
                    {completed?.row?.ratingLabel}
                    {earlier.map((r) => (
                      <span key={r.key} className="run-hint" title={r.review ? r.review.slice(0, 160) : undefined}>
                        Run {r.number}: {r.score}/10
                      </span>
                    ))}
                  </>
                ) : undefined
              }
            >
              {d.latest?.score == null ? (
                dash
              ) : (
                <>
                  {d.latest.score}
                  <small>/10</small>
                </>
              )}
            </Key>
            <Key label="Played">{fmt(played)}</Key>
            <Key label="Completed" sub={completed?.row ? pluralize(completed.row.daysAgo, "day ago", "days ago") : undefined}>
              {niceDate(d.latest?.completedOn)}
            </Key>
          </dl>
          <dl className="dw-facts">
            <Fact label="Rating">{d.latest?.score == null ? dash : <Stars value={completed?.row?.stars} />}</Fact>
            <Fact label="Recommend">{d.latest?.recommend ?? dash}</Fact>
            <Fact label="Pace vs HLTB" sub={completed?.row?.paceFlag ? (completed.row.paceFlag === "slow" ? "Slower than HLTB main" : "Faster than HLTB main") : undefined}>
              {formatRatio(completed?.row?.paceVsHltb)}
            </Fact>
            <Fact label="100%">{d.latest?.hundredPercent == null ? dash : d.latest.hundredPercent ? "Yes" : "No"}</Fact>
            <Fact label="Achievements">{completed?.row?.achievementsLabel ?? dash}</Fact>
            <Fact label="Released">{game.releaseYear ?? dash}</Fact>
            <Fact label="Added">{niceDate(game.addedOn)}</Fact>
          </dl>
        </>
      )}

      {status === "backlog" && !game.owned ? (
        <section aria-labelledby="dw-price">
          <h3 id="dw-price" className="dw-h3">
            Price
          </h3>
          <PriceBlock gameId={game.id} />
        </section>
      ) : null}

      <section aria-labelledby="dw-hltb">
        <h3 id="dw-hltb" className="dw-h3">
          How long to beat
        </h3>
        <HltbBars game={d.game} played={played} hue={STATUS_HUE[status]} />
      </section>

      <SourceFacts d={d} />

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
            {v != null ? <i className="grow-x" style={{ ["--p" as string]: v / max }} /> : null}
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

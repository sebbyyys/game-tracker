import { ExternalLink, StickyNote } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { buildRuns, costPerHourMinor, earlierScoredRuns, formatDuration, formatMinor, formatPaid, formatPercent, formatRatio, lifetimeMin, pluralize, runLength, SOURCE_LABEL, type Game } from "@gt/core";
import { STATUS_HUE } from "../../lib/nav.ts";
import { useSettings } from "../../lib/queries.ts";
import { pickTip } from "../../lib/pickTip.ts";
import { storyText } from "../../lib/story.ts";
import { useTargetActions } from "../achievements/targetActions.ts";
import { TargetRow } from "../achievements/TargetRow.tsx";
import { drawerSections, targetCounts } from "../achievements/targets.ts";
import { LengthLabel, PriorityLabel, backloggdUrl, hltbUrl } from "../backlog/shared.tsx";
import { useShowProgress } from "../playing/parts.tsx";
import { Icon, Stars, Warn } from "../ui.tsx";
import { PriceBlock } from "../wishlist/PriceBlock.tsx";
import { LatestNews } from "./LatestNews.tsx";
import { RelatedGames } from "./RelatedGames.tsx";
import { CRITIC_LABEL, Fact, Key, niceDate, type DrawerData } from "./shared.tsx";
import { SourceFacts } from "./SourceFacts.tsx";
import "../../styles/runs.css";
import "../../styles/ach-targets.css";
import { OngoingHint } from "./OngoingField.tsx";

const dash = <span className="dash">—</span>;
const fmt = (m: number | null | undefined) => (m == null ? dash : formatDuration(m));

/** `mid` is the window in the middle: two columns, with recent play history and achievements added. At the side nothing changes. */
export function OverviewTab({ d, mid, onTab, onAddNote }: { d: DrawerData; mid: boolean; onTab: (tab: "history" | "achievements") => void; onAddNote: () => void }) {
  const settings = useSettings();
  const progress = useShowProgress();
  const { game, backlog, playing, completed } = d;
  const status = game.status;
  const runs = useMemo(() => buildRuns(d.game, d.detail.playthroughs, d.detail.completions), [d.game, d.detail.playthroughs, d.detail.completions]);
  const earlier = useMemo(() => earlierScoredRuns(runs), [runs]);
  // The review of the finish whose score is shown: typed on the finish, else on its run.
  const review = d.latest ? (runs.find((r) => r.completionId === d.latest!.id)?.review ?? d.latest.notes) : null;
  const totalNote = playing && playing.row.totalMin > playing.row.playedMin ? `${formatDuration(playing.row.totalMin)} total` : undefined;
  const played = status === "playing" ? (playing?.row.playedMin ?? null) : status === "completed" ? (completed?.row?.playedMin ?? d.latest?.playedMin ?? null) : null;
  // The story time of the run on show: the current run's, or the latest completion's.
  const storyMin = (status === "playing" ? d.playing?.playthrough.storyMin : status === "completed" ? d.latest?.storyMin : null) ?? null;
  const playSub = [storyText(storyMin), totalNote].filter(Boolean).join(" · ") || undefined;

  const stale = playing?.row.stale ? <Warn>{playing.row.daysSincePlayed == null ? "Not played yet" : `Not played for ${pluralize(playing.row.daysSincePlayed, "day")}`}</Warn> : undefined;
  // Beside your own score; without one, the critics' score is a line under Details.
  const critics = d.latest?.score != null && game.criticScore != null && game.criticSource ? `Critics ${game.criticScore}/100, ${CRITIC_LABEL[game.criticSource]}` : null;
  // With progress off: how long the game is, never held against the time played.
  const length = !progress && d.playing ? runLength(d.playing.playthrough, game) : null;

  // What it cost, held against the total time this page shows: nothing at all without a price.
  const total = status === "completed" ? played : status === "playing" ? (playing?.row.totalMin ?? null) : lifetimeMin(game, d.detail.playthroughs, d.detail.completions);
  const perHour = costPerHourMinor(game.paidMinor, game.paidCurrency, total);
  const paid = formatPaid(game.paidMinor, game.paidCurrency);
  const paidFact = paid ? (
    <Fact label="Paid" sub={perHour === null ? undefined : `${formatMinor(perHour, game.paidCurrency!)} an hour`}>
      {paid}
    </Fact>
  ) : null;

  // The facts sit under the headline figures at the side, and under "Details" in the right column of the window.
  let facts: React.ReactNode = null;
  if (status === "backlog")
    facts = (
      <dl className="dw-facts">
        <Fact label="Pick score">{backlog?.pickScore ?? dash}</Fact>
        <Fact label="Priority">
          <PriorityLabel priority={game.priority} />
        </Fact>
        <Fact label="Main + extra">{fmt(game.hltbExtraMin)}</Fact>
        <Fact label="100%">{fmt(game.hltb100Min)}</Fact>
        <Fact label="100% ÷ main">{formatRatio(backlog?.completionistRatio)}</Fact>
        <Fact label="Age">{backlog?.releaseAge == null ? dash : pluralize(backlog.releaseAge, "year")}</Fact>
        <Fact label={game.owned ? "Got it" : "Wishlisted"}>{niceDate(game.addedOn)}</Fact>
        {paidFact}
      </dl>
    );
  else if (status === "playing" && playing && !game.ongoing)
    facts = (
      <dl className="dw-facts">
        <Fact label="Target">{playing.row.target}</Fact>
        <Fact label="Started">{niceDate(d.playing?.playthrough.startedOn)}</Fact>
        <Fact label="Days active">{playing.row.daysActive ?? dash}</Fact>
        <Fact label="Pace per week">{fmt(playing.row.paceMinPerWeek)}</Fact>
        {progress ? (
          <>
            <Fact label="Estimated finish" sub={playing.row.onHold ? "On hold" : undefined}>
              {playing.row.onHold ? dash : niceDate(playing.row.estFinish)}
            </Fact>
            <Fact label="Last played" sub={stale}>
              {niceDate(playing.row.lastPlayedOn)}
            </Fact>
          </>
        ) : null}
        {paidFact}
      </dl>
    );
  else if (status === "playing" && playing)
    facts = (
      <dl className="dw-facts">
        <Fact label="Started">{niceDate(d.playing?.playthrough.startedOn)}</Fact>
        <Fact label="Last played">{niceDate(playing.row.lastPlayedOn)}</Fact>
        {paidFact}
      </dl>
    );
  else if (status === "completed")
    facts = (
      <dl className="dw-facts">
        <Fact label="Rating">{d.latest?.score == null ? dash : <Stars value={completed?.row?.stars} />}</Fact>
        <Fact label="Recommend">{d.latest?.recommend ?? dash}</Fact>
        {progress ? (
          <Fact label="Pace vs HLTB" sub={completed?.row?.paceFlag ? (completed.row.paceFlag === "slow" ? "Slower than HLTB main" : "Faster than HLTB main") : undefined}>
            {formatRatio(completed?.row?.paceVsHltb)}
          </Fact>
        ) : null}
        <Fact label="100%">{d.latest?.hundredPercent == null ? dash : d.latest.hundredPercent ? "Yes" : "No"}</Fact>
        <Fact label="Achievements">{completed?.row?.achievementsLabel ?? dash}</Fact>
        <Fact label="Released">{game.releaseYear ?? dash}</Fact>
        <Fact label="Got it">{niceDate(game.addedOn)}</Fact>
        {paidFact}
      </dl>
    );

  const notes = game.notes ? (
      <section aria-labelledby="dw-notes">
        <h3 id="dw-notes" className="dw-h3">
          Notes
        </h3>
        <p className="dw-prose">{game.notes}</p>
      </section>
    ) : null;

  return (
    <div className="dw-sec dw-ov">
      <div className="dw-col">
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
            {mid ? null : facts}
          </>
        )}
        {status === "playing" && playing && !game.ongoing && !progress && (
          <>
            <dl className="dw-keys">
              <Key hero label="Played" sub={playSub}>
                {fmt(playing.row.playedMin)}
              </Key>
              <Key label="Last played" sub={stale}>
                {niceDate(playing.row.lastPlayedOn)}
              </Key>
              <Key label="To beat" sub={length?.of}>
                {fmt(length?.min)}
              </Key>
            </dl>
            {mid ? null : facts}
          </>
        )}
        {status === "playing" && playing && !game.ongoing && progress && (
          <>
            <dl className="dw-keys">
              <Key hero label="Progress" sub={`to ${playing.row.target}`}>
                {formatPercent(playing.row.progress)}
              </Key>
              <Key label="Played" sub={playSub}>
                {fmt(playing.row.playedMin)}
              </Key>
              <Key label="Hours left">{fmt(playing.row.hoursLeftMin)}</Key>
            </dl>
            <div className="dw-prog" role="img" aria-label={`Progress to ${playing.row.target}: ${formatPercent(playing.row.progress)}`}>
              <i className="grow-x" style={{ ["--p" as string]: Math.min(1, Math.max(0, playing.row.progress ?? 0)) }} />
            </div>
            {mid ? null : facts}
          </>
        )}
        {status === "playing" && playing && game.ongoing && (
          <>
            <dl className="dw-keys">
              <Key hero label="Played" sub={playSub ?? "Ongoing, no end"}>
                {fmt(playing.row.playedMin)}
              </Key>
              <Key label="Days active">{playing.row.daysActive ?? dash}</Key>
              <Key label="Pace per week">{fmt(playing.row.paceMinPerWeek)}</Key>
            </dl>
            {mid ? null : facts}
          </>
        )}
        {status === "playing" && d.active ? (
          <button type="button" className="btn sm dw-more dw-addnote" onClick={onAddNote}>
            <Icon icon={StickyNote} /> Add note
          </button>
        ) : null}
        {status === "completed" && (
          <>
            <dl className="dw-keys">
              <Key
                hero
                label="Score"
                sub={
                  completed?.row?.ratingLabel || earlier.length || critics ? (
                    <>
                      {completed?.row?.ratingLabel}
                      {earlier.map((r) => (
                        <span key={r.key} className="run-hint" title={r.review ? r.review.slice(0, 160) : undefined}>
                          Run {r.number}: {r.score}/10
                        </span>
                      ))}
                      {critics ? <span className="dw-critics">{critics}</span> : null}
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
              <Key label="Played" sub={storyText(storyMin) ?? undefined}>
                {fmt(played)}
              </Key>
              <Key label="Completed" sub={completed?.row ? pluralize(completed.row.daysAgo, "day ago", "days ago") : undefined}>
                {niceDate(d.latest?.completedOn)}
              </Key>
            </dl>
            {review?.trim() ? <Review key={d.latest!.id} text={review} /> : null}
            {mid ? null : facts}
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
          <HltbBars game={d.game} played={progress ? played : null} plain={!progress && (status === "playing" || status === "completed")} hue={STATUS_HUE[status]} you={storyMin != null && played != null ? { story: storyMin, total: played, full: status === "completed" ? d.latest?.hundredPercent === true : d.playing?.playthrough.target === "100%" } : null} />
        </section>
        {mid ? <RecentPlay d={d} onAll={() => onTab("history")} /> : null}
      </div>

      <div className="dw-col">
        {mid ? notes : null}
        {mid ? <AchievementGlance d={d} onAll={() => onTab("achievements")} /> : null}
        <SourceFacts d={d}>{mid ? facts : null}</SourceFacts>

        <RelatedGames key={game.id} gameId={game.id} />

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

        {mid ? null : notes}
        {genreLine(game) ? <p className="dw-note">{genreLine(game)}</p> : null}
        {game.steamAppId != null ? <LatestNews gameId={game.id} appId={game.steamAppId} /> : null}
      </div>
    </div>
  );
}

/** "Genre: X", or every genre the store lists when there are several, with yours first if it isn't one of them. */
function genreLine({ genre, genres }: Pick<Game, "genre" | "genres">): string | null {
  if (!genres || genres.length < 2) return genre ? `Genre: ${genre}` : null;
  const own = genre && !genres.some((g) => g.toLowerCase() === genre.trim().toLowerCase()) ? [genre] : [];
  return `Genres: ${[...own, ...genres].join(", ")}`;
}

/** Your review, under the score: a long one shows its first lines until you ask for the rest. */
function Review({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const measure = () => setLong(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, [text, open]);
  return (
    <section aria-labelledby="dw-review" className="dw-review">
      <h3 id="dw-review" className="dw-h3">
        Review
      </h3>
      <p ref={ref} className={open ? "dw-prose" : "dw-prose clamp"}>
        {text}
      </p>
      {long ? (
        <button type="button" className="btn sm dw-more" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? "Show less" : "Show more"}
        </button>
      ) : null}
    </section>
  );
}

const RECENT = 6;
const GLANCE = 5;

/** The last days played, newest first. The Play history tab has them all, with editing. */
function RecentPlay({ d, onAll }: { d: DrawerData; onAll: () => void }) {
  const list = d.detail.playthroughs.flatMap((p) => p.sessions).sort((a, b) => b.playedOn.localeCompare(a.playedOn) || b.id - a.id);
  if (!list.length) return null;
  return (
    <section aria-labelledby="dw-recent">
      <h3 id="dw-recent" className="dw-h3">
        Recent play history
      </h3>
      <ul className="dw-recent">
        {list.slice(0, RECENT).map((s) => (
          <li key={s.id}>
            <span>{s.playedOn === d.today ? "Today" : niceDate(s.playedOn)}</span>
            <span className={`src-tag ${s.source}`}>{SOURCE_LABEL[s.source]}</span>
            <b className="num">{formatDuration(s.minutes)}</b>
          </li>
        ))}
      </ul>
      <button type="button" className="btn sm dw-more" onClick={onAll}>
        All play history
      </button>
    </section>
  );
}

/** A few achievements (targets first, then locked, then the newest unlocked), with the same rows as the Achievements tab. */
function AchievementGlance({ d, onAll }: { d: DrawerData; onAll: () => void }) {
  const tg = useTargetActions();
  const list = d.achievements;
  if (!list.length) return null;
  const { going, locked, unlocked } = drawerSections(list);
  const counts = targetCounts(list);
  return (
    <section aria-labelledby="dw-glance" className="dw-glance">
      <h3 id="dw-glance" className="dw-h3">
        Achievements, {counts.unlocked} of {counts.all}
      </h3>
      <ul className="dw-ach tg-list">
        {[...going, ...locked, ...unlocked].slice(0, GLANCE).map((a) => (
          <TargetRow key={a.id} a={a} today={d.today} busy={tg.busy} onTarget={(x) => void tg.setTarget(x, !x.target)} />
        ))}
      </ul>
      <button type="button" className="btn sm dw-more" onClick={onAll}>
        All achievements
      </button>
    </section>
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

/**
 * `plain` writes the times without tracks: beside your own play time a half-full one reads as how far you are.
 * With a story time (`you`), yours is written by the main length, and your total by the 100% length when it is one that
 * reaches 100% (`full`), else by Main + extra.
 */
function HltbBars({ game, played, plain, hue, you }: { game: DrawerData["game"]; played: number | null; plain: boolean; hue: string; you: { story: number; total: number; full: boolean } | null }) {
  const bars: [string, number | null][] = [
    ["Main", game.hltbMainMin],
    ["Main + extra", game.hltbExtraMin],
    ["100%", game.hltb100Min],
  ];
  const max = Math.max(1, ...bars.map(([, v]) => v ?? 0), played ?? 0);
  const yours = (label: string) => (!you || (label !== "Main" && label !== (you.full ? "100%" : "Main + extra")) ? undefined : `You: ${formatDuration(label === "Main" ? you.story : you.total)}`);
  if (bars.every(([, v]) => v == null)) return <p className="dw-note">No times yet. Add them on the Details tab.</p>;
  if (plain)
    return (
      <dl className="dw-facts">
        {bars.map(([label, v]) => (v == null ? null : <Fact key={label} label={label} sub={yours(label)}>{formatDuration(v)}</Fact>))}
      </dl>
    );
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
          {yours(label) ? <span className="hb-you num">{yours(label)}</span> : null}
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

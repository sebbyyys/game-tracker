import { ExternalLink } from "lucide-react";
import { formatDuration, pluralize } from "@gt/core";
import { relativeTime } from "../../lib/suggestions.ts";
import { ago, lastPlayedText, shortDate } from "../../lib/dates.ts";
import { useGame } from "../../lib/queries.ts";
import { backloggdUrl, hltbUrl } from "../backlog/shared.tsx";
import { BigDuration, Icon } from "../ui.tsx";
import { Bar, Pct, TimeLeft, type PlayingItem } from "./parts.tsx";
import { PlatformLabel } from "../platforms/PlatformIcon.tsx";
import { storyText } from "../../lib/story.ts";
import { SyncedMark } from "../steam/SyncSteam.tsx";

/** Everything extra Now playing shows about a game. The table view carries some of it; genre, the middle length, notes and achievements come from the game's own record (one cached request per game). */
export interface Facts {
  genre: string | null;
  year: number | null;
  main: number | null;
  extra: number | null;
  full: number | null;
  /** Steam's total play time, with when it was read; null when the game isn't linked or hasn't been read yet. */
  steam: { min: number; ago: string } | null;
  ach: { done: number; total: number } | null;
  notes: string | null;
  area: string | null;
  steamAppId: number | null;
  backloggd: string | null;
  hltb: string | null;
}

export function useFacts(item: PlayingItem): Facts {
  const g = item.game;
  const d = useGame(g.id).data;
  const dg = d?.game;
  const ach = d?.achievements.length ? { done: d.achievements.filter((a) => a.status === "Unlocked").length, total: d.achievements.length } : null;
  return {
    genre: dg?.genre ?? null,
    year: g.releaseYear,
    main: g.hltbMainMin,
    extra: dg?.hltbExtraMin ?? null,
    full: g.hltb100Min,
    steam: g.steamPlaytimeMin != null && g.steamPlaytimeSyncedAt ? { min: g.steamPlaytimeMin, ago: relativeTime(g.steamPlaytimeSyncedAt) } : null,
    ach,
    notes: item.playthrough.notes?.trim() || dg?.notes?.trim() || null,
    area: item.row.currentArea?.trim() || null,
    steamAppId: g.steamAppId,
    backloggd: backloggdUrl(g.title, dg?.backloggdUrl),
    hltb: hltbUrl(g.title, dg?.hltbUrl),
  };
}

/** "Role-playing, 2024": the genre and release year, whichever are known. */
export const genreYear = (f: Facts) => [f.genre, f.year].filter(Boolean).join(", ");

/** "Steam 120h": hours are enough for a total this big. */
export const steamHours = (min: number) => (min < 60 ? `${min}m` : `${Math.round(min / 60).toLocaleString("en")}h`);

/** The small right-hand facts of a list row: achievements and last played. */
export function RowFacts({ f, row, lastPlayed }: { f: Facts; row: PlayingItem["row"]; lastPlayed: boolean }) {
  const lines: [string, string, string?][] = [];
  if (f.ach) lines.push(["Achievements", `${f.ach.done} of ${pluralize(f.ach.total, "achievement")}`]);
  if (lastPlayed) lines.push(["Last played", row.lastPlayedOn ? `Last played ${ago(row.daysSincePlayed)}` : "Not played yet"]);
  return (
    <span className="pl-facts">
      {lines.map(([k, t, title]) => (
        <span key={k} title={title}>
          {t}
        </span>
      ))}
    </span>
  );
}

/**
 * Main, Main+Extra and 100% side by side; the one you're aiming for is highlighted. With a story time (`you`), yours is
 * written under the main length, and your total so far under 100% when that is the target (`full`), else under Extra.
 */
export function Lengths({ f, target, you }: { f: Facts; target: string; you?: { story: number; total: number; full: boolean } | null }) {
  const cells: [string, string, number | null][] = [
    ["Main", "Main", f.main],
    ["Main+Extra", "Extra", f.extra],
    ["100%", "100%", f.full],
  ];
  if (cells.every((c) => c[2] == null)) return null;
  return (
    <ul className="lens" aria-label="Length from HowLongToBeat">
      {cells.map(([key, label, min]) => (
        <li key={key} className={key === target ? "on" : undefined} aria-current={key === target ? "true" : undefined}>
          <span>{label}</span>
          <b>{min == null ? "—" : formatDuration(min)}</b>
          {you && (key === "Main" || key === (you.full ? "100%" : "Main+Extra")) ? <span>You: {formatDuration(key === "Main" ? you.story : you.total)}</span> : null}
        </li>
      ))}
    </ul>
  );
}

/** Steam, Backloggd and HowLongToBeat as small icon links (new tab; the same links the game drawer has). */
export function LinkIcons({ f, title }: { f: Facts; title: string }) {
  const links: [string, string | null][] = [
    ["Steam", f.steamAppId ? `https://store.steampowered.com/app/${f.steamAppId}` : null],
    ["Backloggd", f.backloggd],
    ["HowLongToBeat", f.hltb],
  ];
  return (
    <span className="np-links">
      {links.map(([name, href]) =>
        href ? (
          <a key={name} href={href} target="_blank" rel="noreferrer noopener" className="chip" aria-label={`${name} page for ${title}`}>
            {name}
            <Icon icon={ExternalLink} />
          </a>
        ) : null,
      )}
    </span>
  );
}

/** The detail list beside the hero and under the two-pane title: only facts that exist, no empty rows. `wide` (two panes) leaves out what the editor right below already shows: dates, area, notes. `head` off drops genre, year and platform (the hero writes them under its title). */
export function FactList({ item, f, today, wide = false, head = true }: { item: PlayingItem; f: Facts; today: string; wide?: boolean; head?: boolean }) {
  const r = item.row;
  const rows: [string, React.ReactNode][] = [];
  const gy = genreYear(f);
  if (gy && head) rows.push(["Genre and year", gy]);
  if (r.platform && head) rows.push(["Platform", <PlatformLabel name={r.platform} size={20} />]);
  if (f.ach && wide) rows.push(["Achievements", <>{f.ach.done} of {f.ach.total} unlocked <span className="sub">{Math.round((f.ach.done / f.ach.total) * 100)}%</span></>]);
  if (r.startedOn && !wide) rows.push(["Started", <>{shortDate(r.startedOn, today)}{r.daysActive != null ? <span className="sub"> {r.daysActive === 0 ? "today" : pluralize(r.daysActive, "day ago", "days ago")}</span> : null}</>]);
  if (f.area && !wide) rows.push(["Where you are", f.area]);
  return (
    <div className={`np-facts${wide ? " wide" : ""}`}>
      {rows.length ? (
        <dl>
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <Lengths f={f} target={item.game.ongoing ? "" : r.target} you={item.playthrough.storyMin != null ? { story: item.playthrough.storyMin, total: r.playedMin, full: r.target === "100%" } : null} />
      {f.notes && !wide ? <p className="np-note" title={f.notes}>{f.notes}</p> : null}
    </div>
  );
}

/** "from Steam, synced 2h ago" or "logged": where the game time comes from. */
export function gameTimeSource(item: PlayingItem, f: Facts): string {
  const r = item.row;
  // A later run shows its own hours; the game's whole clock is the small secondary figure.
  const total = r.totalMin > r.playedMin ? `, ${formatDuration(r.totalMin)} total` : "";
  if (r.playedSource !== "steam") return `logged${total}`;
  return `${f.steam ? `from Steam, synced ${f.steam.ago}` : "from Steam"}${total}`;
}

/** The hero's compact stat row: game time, progress, last played and achievements. Ongoing games have no progress. */
export function HeroStats({ item, f, today, showProgress }: { item: PlayingItem; f: Facts; today: string; showProgress: boolean }) {
  const r = item.row;
  const pct = Math.round((r.progress ?? 0) * 100);
  const hasProgress = showProgress && r.targetMin != null && r.progress != null;
  return (
    <dl className="hero-stats" aria-label={`Stats for ${r.title}`}>
      <div>
        <dt>Game time</dt>
        <dd>
          <b><BigDuration minutes={r.playedMin} /></b>
          <span className="sub">{r.playedSource === "steam" ? <SyncedMark game={item.game} buttonOnly /> : null}{gameTimeSource(item, f)}</span>
          {item.playthrough.storyMin != null ? <span className="sub">{storyText(item.playthrough.storyMin)}</span> : null}
        </dd>
      </div>
      {hasProgress ? (
        <div className="hs-prog">
          <dt>Progress</dt>
          <dd>
            <b><Pct pct={pct} /></b>
            <Bar title={r.title} frac={r.progress ?? 0} pct={pct} head={false} />
            <span className="sub">{r.hoursLeftMin != null ? <><TimeLeft minutes={r.hoursLeftMin} /> left</> : null}</span>
          </dd>
        </div>
      ) : null}
      <div>
        <dt>Last played</dt>
        <dd>
          <b>{lastPlayedText(r, today)}</b>
        </dd>
      </div>
      {f.ach ? (
        <div>
          <dt>Achievements</dt>
          <dd>
            <b>{f.ach.done} / {f.ach.total}</b>
            <span className="sub">{Math.round((f.ach.done / f.ach.total) * 100)}%</span>
          </dd>
        </div>
      ) : null}
    </dl>
  );
}

import { ExternalLink } from "lucide-react";
import { formatDuration } from "@gt/core";
import { relativeTime } from "../../lib/suggestions.ts";
import { ago, shortDate } from "../../lib/dates.ts";
import { useGame } from "../../lib/queries.ts";
import { backloggdUrl, hltbUrl } from "../backlog/shared.tsx";
import { Icon } from "../ui.tsx";
import type { PlayingItem } from "./parts.tsx";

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

/** The small right-hand facts of a list row: Steam time, achievements, estimated finish, last played. At most four short lines. */
export function RowFacts({ f, row, today, lastPlayed }: { f: Facts; row: PlayingItem["row"]; today: string; lastPlayed: boolean }) {
  const est = row.estFinish;
  const lines: [string, string, string?][] = [];
  if (f.steam) lines.push(["Steam", `${steamHours(f.steam.min)} on Steam`, `Steam play time, read ${f.steam.ago}`]);
  if (f.ach) lines.push(["Achievements", `${f.ach.done} of ${f.ach.total} achievements`]);
  if (est) lines.push(["Estimated finish", `Done by ${shortDate(est, today)}`, "At your pace over the last weeks"]);
  if (lastPlayed) lines.push(["Last played", row.lastPlayedOn ? `Played ${ago(row.daysSincePlayed)}` : "Not played yet"]);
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

/** Main, Main+Extra and 100% side by side; the one you're aiming for is highlighted. */
export function Lengths({ f, target }: { f: Facts; target: string }) {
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

/** The detail list beside the hero and under the two-pane title: only facts that exist, no empty rows. `wide` (two panes) leaves out what the editor right below already shows: dates, area, notes. */
export function FactList({ item, f, today, wide = false }: { item: PlayingItem; f: Facts; today: string; wide?: boolean }) {
  const r = item.row;
  const rows: [string, React.ReactNode][] = [];
  const gy = genreYear(f);
  if (gy) rows.push(["Genre and year", gy]);
  if (f.steam) rows.push(["Steam play time", <>{formatDuration(f.steam.min)} <span className="sub">read {f.steam.ago}</span></>]);
  if (f.ach) rows.push(["Achievements", <>{f.ach.done} of {f.ach.total} unlocked <span className="sub">{Math.round((f.ach.done / f.ach.total) * 100)}%</span></>]);
  if (r.startedOn && !wide) rows.push(["Started", <>{shortDate(r.startedOn, today)}{r.daysActive != null ? <span className="sub"> {r.daysActive === 0 ? "today" : `${r.daysActive} days ago`}</span> : null}</>]);
  if (r.estFinish && !wide) rows.push(["Estimated finish", <>{shortDate(r.estFinish, today)}{r.paceMinPerWeek != null ? <span className="sub"> at {formatDuration(Math.round(r.paceMinPerWeek))} a week</span> : null}</>]);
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
      <Lengths f={f} target={item.game.ongoing ? "" : r.target} />
      {f.notes && !wide ? <p className="np-note" title={f.notes}>{f.notes}</p> : null}
    </div>
  );
}

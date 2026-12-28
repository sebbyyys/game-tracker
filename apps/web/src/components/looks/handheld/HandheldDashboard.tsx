import type { ReactNode } from "react";
import { weekSummary, yearOf } from "@gt/core";
import { sessionsFrom } from "../../../lib/prefetch.ts";
import { usePlaying, useSessions, useStats } from "../../../lib/queries.ts";
import { PANEL_BY_ID } from "../../dashboard/panels.ts";
import { STATS_TABS, type StatsTab } from "../../dashboard/StatsPanel.tsx";
import { lastPlayedGame, withSteamPlayed } from "../../playing/order.ts";
import { useShowProgress, type PlayingItem } from "../../playing/parts.tsx";
import { Console, type ConsoleTab } from "./Console.tsx";
import { Deck } from "./Deck.tsx";
import { dashSentence } from "./lib.ts";
import { Recent, Soon, Totals, UpNext } from "./lists.tsx";
import { Goals, Tape, Week } from "./time.tsx";
import "./dashboard.css";

interface Props {
  /** Visible panel ids, in the saved order. */
  shown: string[];
  today: string;
  editing: boolean;
  /** A card set to Wide in Edit dashboard. */
  wide: (id: string) => boolean;
  /** Coming soon may shrink to one line under Up next: not on a dashboard saved before that. */
  foldSoon: boolean;
  /** A panel on the page has this week's hours already. */
  weekBelow: boolean;
  /** A panel with its edit strip: `own` is this look's drawing of it, without it the usual one is used. */
  panel: (id: string, own?: ReactNode) => ReactNode;
  /** What the Stats card's tabs hold. */
  stats: Record<StatsTab, () => ReactNode>;
}

/** Panels that sit two to a row on a wide screen; the rest take the whole width. */
const HALF = new Set(["goal", "finished", "backlog", "sessions", "upnext", "recent", "kpis", "achievements", "deal", "comingsoon"]);

export default function HandheldDashboard({ shown, today, editing, wide, foldSoon, weekBelow, panel, stats }: Props) {
  // The screen takes in the readouts that aren't panels of their own here, so nothing shows twice.
  const tabs: ConsoleTab[] = [
    ...(shown.includes("sessions") ? [] : [{ id: "week", label: "Last 7 days", body: () => <Week today={today} onScreen /> }]),
    ...(shown.includes("goal") ? [] : [{ id: "goals", label: "Goals", body: () => <Goals /> }]),
    ...(shown.includes("rhythm") ? [] : [{ id: "tape", label: "12 weeks", body: () => <Tape today={today} /> }]),
    ...(shown.includes("kpis") ? [] : [{ id: "told", label: "All told", body: () => <Totals /> }]),
    ...STATS_TABS.map(([id, label]) => ({ id, label, body: stats[id] })),
  ];
  const own = (id: string): ReactNode => {
    switch (id) {
      case "stats": return <Console tabs={tabs} />;
      case "goal": return <Goals />;
      case "sessions": return <Week today={today} />;
      case "rhythm": return <Tape today={today} />;
      case "upnext": return <UpNext />;
      case "recent": return <Recent />;
      case "kpis": return <Totals />;
      case "comingsoon": return <Soon today={today} />;
      default: return undefined;
    }
  };
  const isHalf = (id: string) => (HALF.has(id) || PANEL_BY_ID.get(id)?.kind === "card") && !wide(id);
  const cell = (id: string) => <div key={id} className="hh-cell" data-panel={id}>{panel(id, own(id))}</div>;
  const rows: ReactNode[] = [];
  for (let i = 0; i < shown.length; i++) {
    const id = shown[i]!;
    const next = shown[i + 1];
    if (id === "hero") {
      // Where you left off sits beside the screen when the two are next to each other (not while editing).
      const side = !editing && next === "leftoff";
      rows.push(<div key={id} className="hh-cell" data-panel={id}>{panel(id, <Deck today={today} keys={!editing} hasLeftOff={shown.includes("leftoff")} side={side ? panel("leftoff") : null} />)}</div>);
      if (side) i += 1;
    } else if (foldSoon && !editing && id === "upnext" && next === "recent" && shown[i + 2] === "comingsoon" && isHalf(id) && isHalf(next)) {
      // Coming soon is one line under Up next.
      rows.push(<div key={id} className="hh-pair"><div className="hh-cell hh-stack" data-panel={id}>{panel(id, own(id))}<Soon today={today} line /></div>{cell(next)}</div>);
      i += 2;
    } else if (isHalf(id) && next !== undefined && next !== "hero" && isHalf(next)) {
      rows.push(<div key={id} className={`hh-pair${id === "goal" ? " goals-first" : ""}`}>{cell(id)}{cell(next)}</div>);
      i += 1;
    } else {
      rows.push(cell(id));
    }
  }
  return (
    <div className="hh-dash">
      <Sentence today={today} weekBelow={weekBelow} />
      {rows}
    </div>
  );
}

/** The page's headline. It takes in the week's hours unless a panel on the page already has them. */
function Sentence({ today, weekBelow }: { today: string; weekBelow: boolean }) {
  const sessions = useSessions({ from: sessionsFrom(today) }).data;
  const stats = useStats();
  const playing = usePlaying();
  const progress = useShowProgress();
  if (!stats.data || !playing.data) return <p className="hh-sentence hh-sentence-wait" aria-hidden="true">&nbsp;</p>;
  const day = playing.data.today || today;
  const games = (playing.data.rows as PlayingItem[]).map((item) => {
    const { row, game } = withSteamPlayed(item, day);
    return { title: row.title, target: row.target, targetMin: row.targetMin, playedMin: row.playedMin, ongoing: game.ongoing, onHold: row.onHold };
  });
  const { goal, statsYear } = stats.data;
  const weekMin = weekBelow || !sessions ? 0 : weekSummary(sessions, [], today).thisMin;
  return <p className="hh-sentence">{dashSentence({ weekMin, done: goal.done, goal: goal.goal, year: statsYear, thisYear: yearOf(today), games, progress, recent: lastPlayedGame(playing.data.rows as PlayingItem[], day)?.title })}</p>;
}

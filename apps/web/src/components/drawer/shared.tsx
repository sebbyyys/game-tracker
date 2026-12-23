import { useEffect, useState } from "react";
import type { CriticSource, RunStatus } from "@gt/core";
import type { Achievement, BacklogRow, Completion, CompletedRow, Game, GameDetail, Playthrough, PlayingRow } from "../../lib/types.ts";

/** Everything the drawer tabs need about one game. Computed numbers come from the server's views. */
export interface DrawerData {
  detail: GameDetail;
  game: Game;
  today: string;
  backlog: BacklogRow | null;
  /** How many backlog games share this pick rank (1 = no tie). */
  pickTies: number;
  playing: { playthrough: Playthrough; row: PlayingRow } | null;
  completed: { completion: Completion | null; row: CompletedRow | null } | null;
  /** The active playthrough, if the game is being played. */
  active: Playthrough | null;
  /** The most recent completion (by date, then id). */
  latest: Completion | null;
  achievements: Achievement[];
}

/** Local draft of a saved value: resets whenever the saved value changes (e.g. after Undo). */
export function useDraft<T>(saved: T): [T, (v: T) => void] {
  const [draft, setDraft] = useState(saved);
  useEffect(() => setDraft(saved), [saved]);
  return [draft, setDraft];
}

export const RUN_STATUS_LABEL: Record<RunStatus, string> = {
  playing: "Playing",
  completed: "Completed",
  mastered: "Mastered",
  dropped: "Dropped",
  shelved: "Shelved",
  stopped: "Stopped",
};

export const CRITIC_LABEL: Record<CriticSource, string> = { metacritic: "Metacritic", igdb: "IGDB" };

export const emptyToNull = (s: string) => (s.trim() === "" ? null : s.trim());

/** yyyy-mm-dd → "12 Dec 2026". */
export function niceDate(iso: string | null | undefined) {
  if (!iso) return "—";
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

/** One of the three headline figures at the top of Overview. */
export function Key({ label, children, sub, hero, title }: { label: string; children: React.ReactNode; sub?: React.ReactNode; hero?: boolean; title?: string }) {
  return (
    <div className={`dw-key${hero ? " lead" : ""}`} title={title}>
      <dt>{label}</dt>
      <dd className="num">{children}</dd>
      {sub ? <div className="sub">{sub}</div> : null}
    </div>
  );
}

/** A label and value line in the two-column facts list. */
export function Fact({ label, children, sub }: { label: string; children: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="dw-fact">
      <dt>{label}</dt>
      <dd className="num">
        {children}
        {sub ? <span className="sub">{sub}</span> : null}
      </dd>
    </div>
  );
}

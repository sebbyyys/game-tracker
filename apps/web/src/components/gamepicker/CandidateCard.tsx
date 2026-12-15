import { Star } from "lucide-react";
import type { ReactNode } from "react";
import { formatDuration } from "@gt/core";
import { Icon } from "../ui.tsx";
import { Cover } from "./Cover.tsx";
import type { Candidate, PickMeta } from "./types.ts";

const STATUS_WORD = { backlog: "backlog", playing: "now playing", completed: "completed" } as const;
const MAX_CHIPS = 3;

function Chips({ items }: { items: string[] }) {
  if (items.length === 0) return null;
  const shown = items.slice(0, MAX_CHIPS);
  return (
    <>
      {shown.map((p) => (
        <span key={p} className="gp-chip">
          {p}
        </span>
      ))}
      {items.length > shown.length ? (
        <span className="gp-chip more" title={items.slice(MAX_CHIPS).join(", ")}>
          +{items.length - shown.length}
        </span>
      ) : null}
    </>
  );
}

export function Lengths({ times }: { times: Candidate["times"] }) {
  if (!times) return <span className="gp-nolen">No lengths found</span>;
  const rows: [string, number | null][] = [
    ["Main story", times.mainMin],
    ["Main + extras", times.extraMin],
    ["Completionist", times.fullMin],
  ];
  return (
    <>
      {rows.map(([label, m]) =>
        m == null ? null : (
          <span key={label} className="gp-len">
            <b>{formatDuration(m)}</b> {label}
          </span>
        ),
      )}
    </>
  );
}

/** The details of one game: picture, title, year, platforms, genres, summary, rating and lengths. */
export function CandidateBody({ c, showTimes = true, summaryLines = 3, children }: { c: PickMeta & Partial<Pick<Candidate, "times" | "alreadyInTracker">>; showTimes?: boolean; summaryLines?: number; children?: ReactNode }) {
  const tracked = c.alreadyInTracker;
  return (
    <div className="gp-body">
      <div className="gp-head">
        <span className="gp-title">{c.title}</span>
        {c.year != null ? <span className="gp-year">{c.year}</span> : null}
        {tracked ? (
          <span className="gp-badge" title={`Already in your tracker (${STATUS_WORD[tracked.status]})`}>
            In tracker
          </span>
        ) : null}
      </div>
      {c.platforms.length > 0 || c.genres.length > 0 ? (
        <div className="gp-tags">
          <Chips items={c.platforms} />
          {c.genres.slice(0, 2).map((g) => (
            <span key={g} className="gp-chip genre">
              {g}
            </span>
          ))}
        </div>
      ) : null}
      {c.summary ? (
        <p className="gp-sum" style={{ WebkitLineClamp: summaryLines }}>
          {c.summary}
        </p>
      ) : null}
      <div className="gp-stats">
        {c.rating != null ? (
          <span className="gp-rate" title="IGDB rating out of 100">
            <Icon icon={Star} size={13} />
            <b>{c.rating}</b> rating
          </span>
        ) : null}
        {showTimes && "times" in c ? <Lengths times={c.times ?? null} /> : null}
      </div>
      {children}
    </div>
  );
}

/** A search result as a listbox option. Selection state and click handling come from the picker. */
export function CandidateOption({ c, id, active, onPick, onHover }: { c: Candidate; id: string; active: boolean; onPick: () => void; onHover: () => void }) {
  return (
    <li id={id} role="option" aria-selected={active} className="gp-card" data-active={active || undefined} onMouseMove={onHover} onClick={onPick}>
      <Cover title={c.title} coverImageId={c.coverImageId} steamAppId={c.steamAppId} wikiPageId={c.wikiPageId ?? null} />
      <CandidateBody c={c} />
    </li>
  );
}

/** The chosen game, shown above a form or review step. */
export function PickedSummary({ c, action }: { c: PickMeta & Partial<Pick<Candidate, "times" | "alreadyInTracker">>; action?: ReactNode }) {
  return (
    <div className="gp-card picked" aria-label={`Chosen game: ${c.title}`} role="group">
      <Cover title={c.title} coverImageId={c.coverImageId} steamAppId={c.steamAppId} wikiPageId={c.wikiPageId ?? null} size="lg" />
      <CandidateBody c={c} showTimes={false} summaryLines={4}>
        {action}
      </CandidateBody>
    </div>
  );
}

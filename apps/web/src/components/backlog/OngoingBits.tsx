import { Info, X } from "lucide-react";
import { useState } from "react";
import { actions, useRunAction } from "../../lib/actions.ts";
import { KINDS, useOngoingSuggestions, type Kind } from "../../lib/ongoing.ts";
import type { Game } from "../../lib/types.ts";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../ui.tsx";
import "../../styles/ongoing.css";

/** Small "Ongoing" badge for a title, like the DLC badge. */
export const OngoingBadge = () => (
  <span className="mk tag ongoing" title="A game you play without an end, left out of backlog totals and Pick for tonight">
    Ongoing
  </span>
);

/** All / Finishable / Ongoing, shared by Backlog and Now playing. With `counts`, each choice says how many games it would show. */
export function KindSeg({ kind, setKind, className = "", label = "Show finishable or ongoing games", counts }: { kind: Kind; setKind: (k: Kind) => void; className?: string; label?: string; counts?: Record<Kind, number> }) {
  return (
    <div className={`seg-ctl kind-seg ${className}`} role="group" aria-label={label}>
      {KINDS.map(([k, l]) => (
        <button key={k} type="button" data-k={k} className={counts?.[k] === 0 ? "is-zero" : undefined} aria-pressed={kind === k} onClick={() => setKind(k)}>
          {l}
          {counts ? <span className="sc">{counts[k]}</span> : null}
        </button>
      ))}
    </div>
  );
}

const DISMISS_KEY = "gt.backlog.ongoingNote";
const signature = (games: Game[]) => games.map((g) => g.id).sort((a, b) => a - b).join(",");

/** One quiet line above the Backlog table when Steam suggests some games might be ongoing. Dismissing hides it until the list of suggestions changes. */
export function OngoingSuggestions() {
  const q = useOngoingSuggestions();
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(DISMISS_KEY);
    } catch {
      return null;
    }
  });
  const [open, setOpen] = useState(false);
  const games = q.data ?? [];
  if (games.length === 0 && !open) return null;
  const sig = signature(games);
  if (dismissed === sig && !open) return null;
  const dismiss = () => {
    setDismissed(sig);
    try {
      localStorage.setItem(DISMISS_KEY, sig);
    } catch {
      /* private mode */
    }
  };
  return (
    <>
      {dismissed !== sig ? (
        <div className="ong-note" role="status">
          <Icon icon={Info} />
          <span>
            Steam suggests {games.length} {games.length === 1 ? "game" : "games"} might be ongoing (multiplayer or live service).
          </span>
          <button type="button" className="linkbtn" onClick={() => setOpen(true)}>
            Review
          </button>
          <button type="button" className="ibtn2" aria-label="Dismiss the ongoing suggestions" onClick={dismiss}>
            <Icon icon={X} />
          </button>
        </div>
      ) : null}
      <ReviewDialog open={open} games={games} onClose={() => setOpen(false)} />
    </>
  );
}

function ReviewDialog({ open, games, onClose }: { open: boolean; games: Game[]; onClose: () => void }) {
  const { run, busy } = useRunAction();
  const mark = (g: Game) => run(() => actions.updateGame(g.id, { ongoing: true }), `${g.title} is marked as ongoing.`);
  const not = (g: Game) => run(() => actions.updateGame(g.id, { ongoingReviewed: true }), `${g.title} is not ongoing.`);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Games that might be ongoing"
      width={560}
      sub="Steam lists these as multiplayer or live service. Games you mark as ongoing are left out of backlog totals and Pick for tonight."
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Close
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={busy || games.length === 0}
            onClick={() => void run(() => actions.bulkUpdate(games.map((g) => g.id), { ongoing: true }), `Marked ${games.length} ${games.length === 1 ? "game" : "games"} as ongoing.`).then(() => onClose())}
          >
            Mark all
          </button>
        </>
      }
    >
      {games.length === 0 ? (
        <p className="muted">Nothing left to review.</p>
      ) : (
        <ul className="ong-list" aria-label="Suggested ongoing games">
          {games.map((g) => (
            <li key={g.id}>
              <span className="ong-t">
                <b>{g.title}</b>
                <span className="muted">{g.ongoingHint}</span>
              </span>
              <button type="button" className="btn primary" disabled={busy} aria-label={`Mark ${g.title} as ongoing`} onClick={() => void mark(g)}>
                Mark ongoing
              </button>
              <button type="button" className="btn" disabled={busy} aria-label={`${g.title} is not ongoing`} onClick={() => void not(g)}>
                Not ongoing
              </button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

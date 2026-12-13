import { Check } from "lucide-react";
import { useEffect, useState } from "react";
import { formatDuration } from "@gt/core";
import { actions, addedText, useRunAction } from "../../lib/actions.ts";
import { useDurationField } from "../../lib/duration-field.ts";
import { hueVars } from "../../lib/nav.ts";
import { useGame, usePick, usePlaying, useTags, type PickQuery } from "../../lib/queries.ts";
import type { Game, PickSuggestion } from "../../lib/types.ts";
import { StartPlayingDialog } from "../actions/StartPlayingDialog.tsx";
import { Dialog } from "../Dialog.tsx";
import { DurationField } from "../DurationField.tsx";
import { ArtCapsule } from "../drawer/Art.tsx";
import { EmptyState, Icon, Skeleton } from "../ui.tsx";
import "../../styles/pick.css";

const KEY = "gt-pick";
const PRESETS: { label: string; minutes: number | null }[] = [
  { label: "30m", minutes: 30 },
  { label: "1h", minutes: 60 },
  { label: "2h", minutes: 120 },
  { label: "3h+", minutes: 180 },
  { label: "No limit", minutes: null },
];
const MODES: { id: NonNullable<PickQuery["mode"]>; label: string }[] = [
  { id: "any", label: "Either" },
  { id: "continue", label: "Keep playing" },
  { id: "new", label: "Start new" },
];

interface Saved { minutes: number | null; mode: NonNullable<PickQuery["mode"]> }
function load(): Saved {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Saved> | null;
    const minutes = typeof v?.minutes === "number" && v.minutes > 0 ? v.minutes : null;
    const mode = v?.mode === "continue" || v?.mode === "new" ? v.mode : "any";
    return { minutes, mode };
  } catch {
    return { minutes: 60, mode: "any" };
  }
}

export function PickDialog({ onClose, onOpenGame }: { onClose: () => void; onOpenGame: (id: number) => void }) {
  const [saved] = useState(load);
  const isPreset = saved.minutes === null || PRESETS.some((p) => p.minutes === saved.minutes);
  const [preset, setPreset] = useState<number | null>(isPreset ? saved.minutes : null);
  const custom = useDurationField(isPreset ? null : saved.minutes);
  const [mode, setMode] = useState(saved.mode);
  const [tag, setTag] = useState("");
  const [seed, setSeed] = useState(0);
  const [starting, setStarting] = useState<Game | null>(null);
  const tags = useTags();

  const customOn = custom.text.trim() !== "" && typeof custom.minutes === "number" && custom.minutes > 0;
  const minutes = customOn ? (custom.minutes as number) : preset;

  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify({ minutes, mode }));
  }, [minutes, mode]);
  useEffect(() => setSeed(0), [minutes, mode, tag]);

  const pick = usePick({ minutes: minutes ?? undefined, mode, tag: tag || undefined, seed, count: 3 });
  const tagList = tags.data ?? [];
  const list = pick.data;

  return (
    <>
      <Dialog
        open
        onClose={onClose}
        title="Pick for tonight"
        sub="A few ideas from what you're playing and your owned backlog."
        width={600}
        onSubmit={() => undefined}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setSeed((s) => s + 1)} disabled={!list || list.length === 0}>
              Show others
            </button>
            <button type="button" className="btn primary" onClick={onClose}>
              Done
            </button>
          </>
        }
      >
        <div className="pk-form">
          <div className="field">
            <span className="lbl" id="pk-time">How much time do you have?</span>
            <div className="pk-presets" role="group" aria-labelledby="pk-time">
              {PRESETS.map((p) => (
                <button
                  type="button"
                  key={p.label}
                  className="pk-opt"
                  aria-pressed={!customOn && preset === p.minutes}
                  onClick={() => { custom.reset(); setPreset(p.minutes); }}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="pk-custom">
              <DurationField label="Or type a length" field={custom} placeholder="e.g. 1h 30m" />
            </div>
          </div>
          <div className="field">
            <span className="lbl" id="pk-mode">What do you feel like?</span>
            <div className="pk-presets pk-modes" role="group" aria-labelledby="pk-mode">
              {MODES.map((m) => (
                <button type="button" key={m.id} className="pk-opt" aria-pressed={mode === m.id} onClick={() => setMode(m.id)}>
                  {m.label}
                </button>
              ))}
            </div>
          </div>
          {tagList.length > 0 ? (
            <div className="field">
              <label htmlFor="pk-tag">Only games tagged</label>
              <select id="pk-tag" className="sel pk-sel" value={tag} onChange={(e) => setTag(e.target.value)}>
                <option value="">Any tag</option>
                {tagList.map((t) => (
                  <option key={t.name} value={t.name}>{t.name} ({t.count})</option>
                ))}
              </select>
            </div>
          ) : null}
        </div>

        <div className="pk-results" aria-live="polite" aria-busy={pick.isFetching}>
          {pick.isPending ? (
            <Skeleton rows={3} height={84} />
          ) : pick.isError ? (
            <EmptyState title="Couldn't load suggestions." action={<button type="button" className="btn" onClick={() => void pick.refetch()}>Try again</button>}>
              Check that the server is running.
            </EmptyState>
          ) : !list || list.length === 0 ? (
            <Empty mode={mode} tag={tag} />
          ) : (
            <ul className="pk-list" data-stale={pick.isPlaceholderData || undefined}>
              {list.map((s) => (
                <PickCard key={s.gameId} s={s} onOpen={() => onOpenGame(s.gameId)} onStart={setStarting} />
              ))}
            </ul>
          )}
        </div>
      </Dialog>
      {starting ? <StartPlayingDialog game={starting} onClose={() => setStarting(null)} onDone={onClose} /> : null}
    </>
  );
}

function Empty({ mode, tag }: { mode: string; tag: string }) {
  const why = tag
    ? `No games tagged "${tag}" match. Pick another tag or choose "Any tag".`
    : mode === "continue"
      ? "Nothing is in Now playing. Choose \"Either\" or \"Start new\" to pull from your backlog."
      : mode === "new"
        ? "There are no owned games in your backlog. Wishlist games are never suggested. Mark a game as owned, or add one."
        : "Nothing is in Now playing and there are no owned games in your backlog. Add a game or mark a wishlist game as owned.";
  return <EmptyState title="Nothing to suggest yet.">{why}</EmptyState>;
}

function PickCard({ s, onOpen, onStart }: { s: PickSuggestion; onOpen: () => void; onStart: (g: Game) => void }) {
  const detail = useGame(s.gameId);
  const playing = usePlaying();
  const { run, busy } = useRunAction();
  const game = detail.data?.game;
  const pt = s.kind === "continue" ? playing.data?.rows.find((r) => r.game.id === s.gameId) : undefined;
  const isNew = s.kind === "new";
  return (
    <li className="pk-card">
      <div className="pk-art">{game ? <ArtCapsule game={game} lookingUp={false} /> : <div className="dwa-cap dwa-shim" aria-hidden="true" />}</div>
      <div className="pk-body">
        <div className="pk-top">
          <span className="pk-kind" style={hueVars(isNew ? "backlog" : "play")}>{isNew ? "Start new" : "Keep playing"}</span>
          {s.fitsTonight ? <span className="pk-fits"><Icon icon={Check} /> Fits tonight</span> : null}
        </div>
        <h3 className="pk-title">
          <button type="button" onClick={onOpen}>{s.title}</button>
        </h3>
        <ul className="pk-reasons">
          {s.reasons.map((r) => <li key={r}>{r}</li>)}
        </ul>
        {/* The reasons already state the time left (in progress) or that it fits tonight; add the length otherwise. */}
        {isNew && !s.fitsTonight ? (
          <p className="pk-left">{s.minutesLeft != null ? `About ${formatDuration(s.minutesLeft)} for the main story` : "No time estimate yet"}</p>
        ) : null}
        <div className="pk-act">
          {isNew ? (
            <button type="button" className="btn primary" disabled={!game} onClick={() => game && onStart(game)}>Start playing</button>
          ) : pt ? (
            [30, 60, 120].map((m) => (
              <button
                key={m}
                type="button"
                className="btn"
                disabled={busy}
                aria-label={`Add ${formatDuration(m)} to ${s.title}`}
                onClick={() => void run(() => actions.addSession(pt.playthrough.id, m), addedText(m, s.title))}
              >
                +{m === 60 ? "1h" : m === 120 ? "2h" : "30m"}
              </button>
            ))
          ) : null}
          <button type="button" className="btn ghost" onClick={onOpen}>Open details</button>
        </div>
      </div>
    </li>
  );
}

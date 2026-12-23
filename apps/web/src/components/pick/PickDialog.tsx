import { Check, ChevronDown } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { formatDuration, MOOD_TAGS, tagKey } from "@gt/core";
import { actions, addedText, useRunAction } from "../../lib/actions.ts";
import { useDurationField } from "../../lib/duration-field.ts";
import { lookOf } from "../../lib/looks.ts";
import { hueVars } from "../../lib/nav.ts";
import { useGameIndex, usePick, usePlaying, useTags, type PickQuery } from "../../lib/queries.ts";
import { useStyle } from "../../lib/theme.ts";
import { useSmallScreen } from "../../lib/use-media.ts";
import type { GameIndexItem, PickSuggestion } from "../../lib/types.ts";
import type { DialogGame } from "../actions/shared.tsx";
import { LogTimeDialog } from "../actions/LogTimeDialog.tsx";
import { StartPlayingDialog } from "../actions/StartPlayingDialog.tsx";
import { Dialog } from "../Dialog.tsx";
import { DurationField } from "../DurationField.tsx";
import { CaseView } from "./CaseView.tsx";
import { GameArt } from "../GameArt.tsx";
import { preloadGameDrawer } from "../GameDrawer.tsx";
import { EmptyState, Icon, Skeleton } from "../ui.tsx";
import "../../styles/pick.css";
import { Select } from "../Select.tsx";
import { artFields } from "../../lib/art.ts";
import { PickIcon } from "../icons/OwnIcon.tsx";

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
  const [linux, setLinux] = useState(false);
  const [seed, setSeed] = useState(0);
  const [starting, setStarting] = useState<DialogGame | null>(null);
  const [logging, setLogging] = useState<{ ptId: number; title: string } | null>(null);
  const [spins, setSpins] = useState(0);
  const [view, setView] = useState<"ideas" | "case">("ideas");
  const small = useSmallScreen();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersShown = !small || filtersOpen;
  const tags = useTags();
  const indexQ = useGameIndex();
  const index = useMemo(() => new Map((indexQ.data ?? []).map((g) => [g.id, g])), [indexQ.data]);

  const customOn = custom.text.trim() !== "" && typeof custom.minutes === "number" && custom.minutes > 0;
  const minutes = customOn ? (custom.minutes as number) : preset;

  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify({ minutes, mode }));
  }, [minutes, mode]);
  useEffect(() => setSeed(0), [minutes, mode, tag, linux]);

  const pick = usePick({ minutes: minutes ?? undefined, mode, tag: tag || undefined, linux, seed, count: 3 }, view === "ideas");
  const tagList = tags.data ?? [];
  const list = pick.data;

  return (
    <>
      <Dialog
        open
        onClose={onClose}
        title="Pick for tonight"
        sub="A few ideas from what you're playing and your owned backlog."
        width={view === "case" ? 880 : 600}
        onSubmit={() => undefined}
        footer={
          <>
            {view === "ideas" ? (
            <button
              type="button"
              className="btn"
              onClick={() => {
                setSeed((s) => s + 1);
                setSpins((n) => n + 1);
              }}
              disabled={!list || list.length === 0}
            >
              <Icon icon={PickIcon} small style={{ rotate: `${spins * 180}deg`, transition: "rotate var(--dur-slow) var(--ease-out)" }} />
              Show others
            </button>
            ) : null}
            <button type="button" className="btn primary" onClick={onClose}>
              Done
            </button>
          </>
        }
      >
        <div className="pk-form">
          <div className="seg-ctl lg pk-view" role="group" aria-label="How to pick">
            <button type="button" aria-pressed={view === "ideas"} onClick={() => setView("ideas")}>Suggestions</button>
            <button type="button" aria-pressed={view === "case"} onClick={() => setView("case")}>Open a case</button>
          </div>
          {small ? (
            <button type="button" className="btn pk-toggle" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((o) => !o)}>
              Change filters <Icon icon={ChevronDown} />
            </button>
          ) : null}
          {filtersShown ? (
          <>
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
            </div>
            {view === "ideas" ? (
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
            ) : null}
            <label className="check pk-linux">
              <input type="checkbox" checked={linux} onChange={(e) => setLinux(e.target.checked)} /> Runs well on Linux
            </label>
            {view === "ideas" || view === "case" ? (
              <div className="field">
                <span className="lbl" id="pk-mood">Mood</span>
                <div className="pk-presets pk-moods" role="group" aria-labelledby="pk-mood">
                  {MOOD_TAGS.map((m) => {
                    const found = tagList.find((t) => tagKey(t.name) === m);
                    const on = tagKey(tag) === m;
                    return (
                      <button type="button" key={m} className="pk-opt" aria-pressed={on} disabled={!found && !on} title={found ? `${found.count} tagged ${m}` : `No game is tagged ${m} yet`} onClick={() => setTag(on ? "" : (found?.name ?? m))}>
                        {m[0]!.toUpperCase() + m.slice(1)}{found ? ` (${found.count})` : ""}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
            <div className="pk-more">
              <DurationField label="Or type a length" field={custom} placeholder="e.g. 1h 30m" />
              {tagList.length > 0 ? (
                <div className="field">
                  <label htmlFor="pk-tag">Only games tagged</label>
                  <Select id="pk-tag" className="pk-sel" value={tag} onChange={setTag} options={[{ value: "", label: "Any tag" }, ...tagList.map((t) => ({ value: t.name, label: `${t.name} (${t.count})` }))]} />
                </div>
              ) : null}
            </div>
          </>
          ) : null}
        </div>

        {view === "case" ? (
          <div className="pk-results">
            <CaseView minutes={minutes} tag={tag} linux={linux} onOpenGame={onOpenGame} onClose={onClose} />
          </div>
        ) : (
        <div className="pk-results" aria-live="polite" aria-busy={pick.isFetching}>
          {pick.isPending ? (
            <Skeleton rows={3} height={112} />
          ) : pick.isError ? (
            <EmptyState title="Couldn't load suggestions." action={<button type="button" className="btn" onClick={() => void pick.refetch()}>Try again</button>}>
              Check that the server is running.
            </EmptyState>
          ) : !list || list.length === 0 ? (
            <Empty mode={mode} tag={tag} linux={linux} />
          ) : (
            // A new set of ideas remounts the list, so its cards fade up one after another; the old set dims while the next loads.
            <ul className="pk-list stagger" key={list.map((x) => x.gameId).join()} data-stale={pick.isPlaceholderData || undefined}>
              {list.map((s) => (
                <PickCard key={s.gameId} s={s} art={index.get(s.gameId)} onOpen={() => onOpenGame(s.gameId)} onStart={setStarting} onLog={setLogging} />
              ))}
            </ul>
          )}
        </div>
        )}
        <div className="pk-fade" aria-hidden="true" />
      </Dialog>
      {starting ? <StartPlayingDialog game={starting} onClose={() => setStarting(null)} onDone={onClose} /> : null}
      {logging ? <LogTimeDialog playthroughId={logging.ptId} title={logging.title} onClose={() => setLogging(null)} /> : null}
    </>
  );
}

function Empty({ mode, tag, linux }: { mode: string; tag: string; linux: boolean }) {
  const why = linux
    ? "No games with a ProtonDB rating of platinum or gold, or a Steam Deck rating of verified or playable, match. Games with no rating yet are left out. Turn off \"Runs well on Linux\" to see everything."
    : tag
    ? `No games tagged "${tag}" match. Pick another tag or choose "Any tag".`
    : mode === "continue"
      ? "Nothing is in Now playing. Choose \"Either\" or \"Start new\" to pull from your backlog."
      : mode === "new"
        ? "There are no owned games in your backlog. Wishlist games are never suggested. Mark a game as owned, or add one."
        : "Nothing is in Now playing and there are no owned games in your backlog. Add a game or mark a wishlist game as owned.";
  return <EmptyState title="Nothing to suggest yet.">{why}</EmptyState>;
}

function PickCard({ s, art, onOpen, onStart, onLog }: { s: PickSuggestion; art: GameIndexItem | undefined; onOpen: () => void; onStart: (g: DialogGame) => void; onLog: (l: { ptId: number; title: string }) => void }) {
  const playing = usePlaying();
  const { run, busy } = useRunAction();
  const { quickAdd } = lookOf(useStyle());
  const small = useSmallScreen();
  const pt = s.kind === "continue" ? playing.data?.rows.find((r) => r.game.id === s.gameId) : undefined;
  const isNew = s.kind === "new";
  const game = { id: s.gameId, title: s.title, ...artFields(art) };
  return (
    <li className="pk-card">
      <button type="button" className="pk-art" onClick={onOpen} tabIndex={-1} aria-hidden="true" onPointerEnter={preloadGameDrawer} onFocus={preloadGameDrawer}>
        <GameArt game={game} variant="card" w={196} />
      </button>
      <div className="pk-body">
        <div className="pk-top">
          <span className="pk-kind" style={hueVars(isNew ? "backlog" : "play")}>{isNew ? "Start new" : "Keep playing"}</span>
          {s.fitsTonight ? <span className="pk-fits"><Icon icon={Check} /> Fits tonight</span> : null}
        </div>
        <h3 className="pk-title">
          <button type="button" onClick={onOpen} onPointerEnter={preloadGameDrawer} onFocus={preloadGameDrawer}>{s.title}</button>
        </h3>
        <ul className="pk-reasons">
          {s.reasons.map((r) => <li key={r}>{r}</li>)}
        </ul>
        {/* The reasons for a game in progress already state the time left (or, with progress off, the length); add it for new ones. */}
        {isNew && !s.fitsTonight ? (
          <p className="pk-left">{s.minutesLeft != null ? `About ${formatDuration(s.minutesLeft)} for the main story` : "No time estimate yet"}</p>
        ) : null}
        <div className="pk-act">
          {isNew ? (
            <button type="button" className="btn primary" onClick={() => onStart(game)}>Start playing</button>
          ) : pt && (!quickAdd || small) ? (
            <button type="button" className="btn primary" onClick={() => onLog({ ptId: pt.playthrough.id, title: s.title })}>Log time</button>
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

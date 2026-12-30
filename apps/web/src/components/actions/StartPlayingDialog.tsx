import { useEffect, useMemo, useState } from "react";
import { buildRuns, continuableRun, defaultStartMode, formatDuration, lifetimeMin, PLAYED_BEFORE_MIN, type StartMode, type Target } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import { futureDay } from "../../lib/dates.ts";
import { useDurationField } from "../../lib/duration-field.ts";
import { useGame, useSettings } from "../../lib/queries.ts";
import { Combobox } from "../Combobox.tsx";
import { DayField } from "../DayField.tsx";
import { TargetPicker } from "../editor/controls.tsx";
import { useEditGame } from "../editor/store.ts";
import { Dialog } from "../Dialog.tsx";
import { DurationField } from "../DurationField.tsx";
import { GameSub, type DialogGame } from "./shared.tsx";
import { useShowProgress } from "../playing/parts.tsx";
import { WaitingRow } from "./WaitingRow.tsx";

/** Backlog → Now playing. Asks for the target and platform (the brief's "Start playing"). */
export function StartPlayingDialog({ game, onClose, onDone }: { game: DialogGame | null; onClose: () => void; onDone?: () => void }) {
  const settings = useSettings();
  const editGame = useEditGame();
  // A slim row (no `platform`) fetches the full game so the platform can be pre-filled.
  const full = useGame(game && game.platform === undefined ? game.id : null);
  const [target, setTarget] = useState<Target>("Main");
  const progress = useShowProgress();
  const [picked, setPicked] = useState<string | null>(null);
  const platform = picked ?? game?.platform ?? full.data?.game.platform ?? "";
  const clock = useDurationField(null);
  const today = new Date().toLocaleDateString("sv");
  // A game with earlier runs asks: continue the latest one, or start a new run (a replay).
  const detail = useGame(game?.id ?? null).data;
  const runs = useMemo(() => (detail ? buildRuns(detail.game, detail.playthroughs, detail.completions) : []), [detail]);
  const last = continuableRun(runs);
  const lifetime = detail ? lifetimeMin(detail.game, detail.playthroughs, detail.completions) : 0;
  const [picked2, setPicked2] = useState<StartMode | null>(null);
  const mode: StartMode = last ? (picked2 ?? defaultStartMode(runs, today)) : "new";
  const [name, setName] = useState("");
  const [clockEdited, setClockEdited] = useState(false);
  const replay = runs.length > 0 && mode === "new";
  // Play time a tracker saw before this start goes on the run unless you untick it.
  const waiting = detail?.waitingTime ?? null;
  const [take, setTake] = useState(true);
  const adding = take ? waiting : null;
  const before = adding ? adding.clockMin : lifetime;
  // A first run of a game Steam already has time for: was that before this run, or part of it?
  const choosing = !!detail && runs.length === 0 && before >= PLAYED_BEFORE_MIN;
  const [counts, setCounts] = useState<"before" | "run" | null>(null);
  const earlier = counts ?? (detail?.game.playedBefore ? "before" : "run");
  const badClock = !choosing && clock.minutes === undefined;
  useEffect(() => {
    if (replay && !clockEdited) clock.reset(before > 0 ? before : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replay, before, clockEdited]);
  const [startedPicked, setStarted] = useState<string | null>(null);
  const started = startedPicked ?? adding?.days[0]?.date ?? today;
  const { run, busy } = useRunAction();
  const platforms = settings.data?.platforms ?? [];
  // Continuing a run keeps its own start date, so there is none to get wrong.
  const late = mode === "new" && !!futureDay(started, today);
  if (!game) return null;
  return (
    <Dialog
      open
      onClose={onClose}
      title="Start playing"
      sub={<GameSub game={game} />}
      onSubmit={async () => {
        if (badClock || late) return;
        // Before the game is read, the server picks the day.
        const startedOn = (detail ? started : startedPicked) || undefined;
        const taken = waiting && !take ? { waitingTime: false } : {};
        const from = adding ? ` with ${formatDuration(adding.minutes)} from ${adding.source}` : "";
        const r = await run(
          () =>
            actions.start(game.id, {
              ...taken,
              ...(runs.length === 0
                ? { target, platform: platform || null, clockStart: choosing ? (earlier === "before" ? before : 0) : (clock.minutes ?? undefined), startedOn }
                : mode === "continue"
                  ? { target, platform: platform || null, mode }
                  : { target, platform: platform || null, mode, clockStart: clock.minutes ?? undefined, startedOn, name: name.trim() || null }),
            }),
          mode === "continue" && last ? `${game.title}: continuing ${last.label}${from && `,${from}`}.` : `${game.title} moved to Now playing${from}.`,
        );
        if (r) {
          onDone?.();
          onClose();
        }
      }}
      footer={
        <>
          <button
            type="button"
            className="btn left"
            onClick={() => {
              onClose();
              editGame(game.id, "game");
            }}
          >
            More details
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || badClock || late}>
            Start playing
          </button>
        </>
      }
    >
      <div className="form-grid">
        {last ? (
          <div className="field span2">
            <span className="lbl" id="runmode">
              Which run?
            </span>
            <div className="seg-ctl lg act-seg" role="group" aria-labelledby="runmode">
              <button type="button" aria-pressed={mode === "continue"} onClick={() => setPicked2("continue")}>
                Continue {last.label}
              </button>
              <button type="button" aria-pressed={mode === "new"} onClick={() => setPicked2("new")}>
                New run
              </button>
            </div>
            <span className="hint">
              {mode === "continue"
                ? `Picks up where ${last.label} stopped, with its ${formatDuration(last.runMin ?? 0)} kept.`
                : adding
                  ? `A replay. It starts with the ${formatDuration(adding.minutes)} below; the ${formatDuration(before)} already on the game stays in the total.`
                  : `A replay. Its hours start from 0; the ${formatDuration(lifetime)} already on the game stays in the total.`}
            </span>
          </div>
        ) : null}
        {choosing ? (
          <div className="field span2">
            <span className="lbl" id="earlier">
              Steam already has {formatDuration(before)}
            </span>
            <div className="seg-ctl lg act-seg" role="group" aria-labelledby="earlier">
              <button type="button" aria-pressed={earlier === "before"} onClick={() => setCounts("before")}>
                From before
              </button>
              <button type="button" aria-pressed={earlier === "run"} onClick={() => setCounts("run")}>
                Part of this run
              </button>
            </div>
            <span className="hint">
              {earlier === "run"
                ? "This run counts all of Steam's time."
                : `This run starts ${adding ? `with the ${formatDuration(adding.minutes)} below` : "from 0"}. The ${formatDuration(before)} stays in the game's total.`}
            </span>
          </div>
        ) : null}
        {mode === "new" && runs.length > 0 ? (
          <div className="field span2">
            <label htmlFor="runname">Run name (optional)</label>
            <input id="runname" className="inp" value={name} maxLength={80} placeholder={`Run ${runs.length + 1}`} onChange={(e) => setName(e.target.value)} />
          </div>
        ) : null}
        <div className="field span2">
          <TargetPicker value={target} onChange={setTarget} labelId="tgt" hint={progress ? "How far you plan to go. It sets the time-left and progress figures." : "How far you plan to go."} />
        </div>
        {waiting ? <WaitingRow waiting={waiting} checked={take} onChange={setTake} today={today} /> : null}
        <div className="field">
          <label htmlFor="plat">Platform</label>
          <Combobox id="plat" value={platform} onChange={setPicked} options={platforms} placeholder="e.g. Linux" />
        </div>
        {mode === "new" ? (
          <>
            <DayField id="sdate" label="Started on" value={started} today={today} onChange={setStarted} />
            {choosing ? null : (
              <DurationField
                label={replay ? "On the clock at start" : "Already played (optional)"}
                field={{ ...clock, setText: (t) => (setClockEdited(true), clock.setText(t)) }}
                placeholder="0h 00m"
              />
            )}
          </>
        ) : null}
      </div>
    </Dialog>
  );
}

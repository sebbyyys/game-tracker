import { useEffect, useMemo, useState } from "react";
import { buildRuns, continuableRun, defaultStartMode, formatDuration, lifetimeMin, type StartMode, type Target } from "@gt/core";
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
  useEffect(() => {
    if (replay && !clockEdited) clock.reset(lifetime > 0 ? lifetime : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replay, lifetime, clockEdited]);
  const [started, setStarted] = useState(today);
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
        if (clock.minutes === undefined || late) return;
        const r = await run(
          () =>
            actions.start(
              game.id,
              runs.length === 0
                ? { target, platform: platform || null, clockStart: clock.minutes ?? undefined, startedOn: started || undefined }
                : mode === "continue"
                  ? { target, platform: platform || null, mode }
                  : { target, platform: platform || null, mode, clockStart: clock.minutes ?? undefined, startedOn: started || undefined, name: name.trim() || null },
            ),
          mode === "continue" && last ? `${game.title}: continuing ${last.label}.` : `${game.title} moved to Now playing.`,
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
          <button className="btn primary" disabled={busy || clock.minutes === undefined || late}>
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
                : `A replay. Its hours start from 0; the ${formatDuration(lifetime)} already on the game stays in the total.`}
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
        <div className="field">
          <label htmlFor="plat">Platform</label>
          <Combobox id="plat" value={platform} onChange={setPicked} options={platforms} placeholder="e.g. Linux" />
        </div>
        {mode === "new" ? (
          <>
            <DayField id="sdate" label="Started on" value={started} today={today} onChange={setStarted} />
            <DurationField
              label={replay ? "On the clock at start" : "Already played (optional)"}
              field={{ ...clock, setText: (t) => (setClockEdited(true), clock.setText(t)) }}
              placeholder="0h 00m"
            />
          </>
        ) : null}
      </div>
    </Dialog>
  );
}

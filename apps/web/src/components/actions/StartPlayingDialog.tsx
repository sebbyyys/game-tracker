import { useState } from "react";
import { TARGETS, type Target } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import { useDurationField } from "../../lib/duration-field.ts";
import { useGame, useSettings } from "../../lib/queries.ts";
import { Combobox } from "../Combobox.tsx";
import { Dialog } from "../Dialog.tsx";
import { DurationField } from "../DurationField.tsx";
import { GameSub, type DialogGame } from "./shared.tsx";

/** Backlog → Now playing. Asks for the target and platform (the brief's "Start playing"). */
export function StartPlayingDialog({ game, onClose, onDone }: { game: DialogGame | null; onClose: () => void; onDone?: () => void }) {
  const settings = useSettings();
  // A slim row (no `platform`) fetches the full game so the platform can be pre-filled.
  const full = useGame(game && game.platform === undefined ? game.id : null);
  const [target, setTarget] = useState<Target>("Main");
  const [picked, setPicked] = useState<string | null>(null);
  const platform = picked ?? game?.platform ?? full.data?.game.platform ?? "";
  const clock = useDurationField(null);
  const today = new Date().toLocaleDateString("sv");
  const [started, setStarted] = useState(today);
  const { run, busy } = useRunAction();
  const platforms = settings.data?.platforms ?? [];
  if (!game) return null;
  return (
    <Dialog
      open
      onClose={onClose}
      title="Start playing"
      sub={<GameSub game={game} />}
      onSubmit={async () => {
        if (clock.minutes === undefined) return;
        const r = await run(
          () => actions.start(game.id, { target, platform: platform || null, clockStart: clock.minutes ?? undefined, startedOn: started || undefined }),
          `${game.title} moved to Now playing.`,
        );
        if (r) {
          onDone?.();
          onClose();
        }
      }}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || clock.minutes === undefined}>
            Start playing
          </button>
        </>
      }
    >
      <div className="form-grid">
        <div className="field span2">
          <span className="lbl" id="tgt">
            Target
          </span>
          <div className="seg-ctl lg act-seg" role="group" aria-labelledby="tgt">
            {TARGETS.map((t) => (
              <button type="button" key={t} aria-pressed={target === t} onClick={() => setTarget(t)}>
                {t}
              </button>
            ))}
          </div>
          <span className="hint">How far you plan to go. It sets the time-left and progress figures.</span>
        </div>
        <div className="field">
          <label htmlFor="plat">Platform</label>
          <Combobox id="plat" value={platform} onChange={setPicked} options={platforms} placeholder="e.g. Linux" />
        </div>
        <div className="field">
          <label htmlFor="sdate">Started on</label>
          <input id="sdate" type="date" className="inp num" value={started} max={today} onChange={(e) => setStarted(e.target.value)} />
        </div>
        <DurationField label="Already played (optional)" field={clock} placeholder="0h 00m" />
      </div>
    </Dialog>
  );
}

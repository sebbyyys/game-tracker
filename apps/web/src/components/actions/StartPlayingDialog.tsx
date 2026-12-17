import { useState } from "react";
import type { Target } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import { useDurationField } from "../../lib/duration-field.ts";
import { useGame, useSettings } from "../../lib/queries.ts";
import { Combobox } from "../Combobox.tsx";
import { TargetPicker } from "../editor/controls.tsx";
import { useEditGame } from "../editor/store.ts";
import { Dialog } from "../Dialog.tsx";
import { DurationField } from "../DurationField.tsx";
import { GameSub, type DialogGame } from "./shared.tsx";

/** Backlog → Now playing. Asks for the target and platform (the brief's "Start playing"). */
export function StartPlayingDialog({ game, onClose, onDone }: { game: DialogGame | null; onClose: () => void; onDone?: () => void }) {
  const settings = useSettings();
  const editGame = useEditGame();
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
          <button className="btn primary" disabled={busy || clock.minutes === undefined}>
            Start playing
          </button>
        </>
      }
    >
      <div className="form-grid">
        <div className="field span2">
          <TargetPicker value={target} onChange={setTarget} labelId="tgt" hint="How far you plan to go. It sets the time-left and progress figures." />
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

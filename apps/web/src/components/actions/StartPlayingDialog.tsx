import { useState } from "react";
import { TARGETS, type Target } from "@gt/core";
import { actions, useRunAction } from "../../lib/actions.ts";
import { useDurationField } from "../../lib/duration-field.ts";
import { useSettings } from "../../lib/queries.ts";
import type { Game } from "../../lib/types.ts";
import { Dialog } from "../Dialog.tsx";
import { DurationField } from "../DurationField.tsx";

/** Backlog → Now playing. Asks for the target and platform (the brief's "Start playing"). */
export function StartPlayingDialog({ game, onClose, onDone }: { game: Game | null; onClose: () => void; onDone?: () => void }) {
  const settings = useSettings();
  const [target, setTarget] = useState<Target>("Main");
  const [platform, setPlatform] = useState<string>(game?.platform ?? "");
  const clock = useDurationField(null);
  const { run, busy } = useRunAction();
  const platforms = settings.data?.platforms ?? [];
  if (!game) return null;
  return (
    <Dialog
      open
      onClose={onClose}
      title="Start playing"
      sub={game.title}
      onSubmit={async () => {
        if (clock.minutes === undefined) return;
        const r = await run(
          () => actions.start(game.id, { target, platform: platform || null, clockStart: clock.minutes ?? undefined }),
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
          <div className="seg-ctl lg" role="group" aria-labelledby="tgt" style={{ marginLeft: 0, alignSelf: "flex-start" }}>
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
          <input id="plat" className="inp" list="plat-list" value={platform} onChange={(e) => setPlatform(e.target.value)} placeholder="e.g. Linux" />
          <datalist id="plat-list">
            {platforms.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
        </div>
        <DurationField label="Already played (optional)" field={clock} placeholder="0h 00m" />
      </div>
    </Dialog>
  );
}

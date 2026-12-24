import { useEffect, useState } from "react";
import { Dialog } from "../Dialog.tsx";
import { DurationField } from "../DurationField.tsx";
import { GamePicker, PickedSummary, pickerHint, type Candidate } from "../gamepicker/index.ts";
import { api, type Mutation } from "../../lib/api.ts";
import { useRunAction } from "../../lib/actions.ts";
import { useDurationField } from "../../lib/duration-field.ts";
import type { LookupItem } from "../../lib/types.ts";
import { toMeta } from "./picks.ts";
import type { PickMeta } from "../gamepicker/index.ts";

/**
 * Search for the item's name, pick the right game, check the lengths (IGDB's time-to-beat, editable) and save them.
 * Saving fills the item through POST /api/lookup/{id}/fill with the picked title as "matched as".
 */
export function FindMatchesDialog({ item, onClose, onFilled }: { item: LookupItem | null; onClose: () => void; onFilled: (itemId: number, meta: PickMeta) => void }) {
  const { run, busy } = useRunAction();
  const [picked, setPicked] = useState<Candidate | null>(null);
  const main = useDurationField();
  const extra = useDurationField();
  const full = useDurationField();

  useEffect(() => {
    if (item) setPicked(null);
  }, [item]);

  const pick = (c: Candidate) => {
    setPicked(c);
    main.reset(c.times?.mainMin ?? null);
    extra.reset(c.times?.extraMin ?? null);
    full.reset(c.times?.fullMin ?? null);
  };
  const bad = main.minutes === undefined || extra.minutes === undefined || full.minutes === undefined;

  const save = async () => {
    if (!item || !picked || bad) return;
    const r = await run(
      () => api<Mutation<LookupItem>>(`/api/lookup/${item.id}/fill`, { method: "POST", json: { main: main.minutes, extra: extra.minutes, completionist: full.minutes, matchedAs: picked.title, matchPct: null } }),
      `Filled in ${item.name} from ${picked.title}.`,
    );
    if (r) {
      onFilled(item.id, toMeta(picked));
      onClose();
    }
  };

  return (
    <Dialog
      open={item !== null}
      onClose={onClose}
      title="Find matches"
      sub={picked ? `Check the lengths for ${item?.name}, then save.` : item ? `Pick the game that matches "${item.name}".` : undefined}
      width={picked ? 600 : 680}
      onSubmit={() => void save()}
      footer={
        <>
          {picked ? (
            <button type="button" className="btn left" onClick={() => setPicked(null)}>
              Back to results
            </button>
          ) : null}
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          {picked ? (
            <button type="submit" className="btn primary" disabled={busy || bad}>
              Save lengths
            </button>
          ) : null}
        </>
      }
    >
      {item && !picked ? <GamePicker key={item.id} initialQuery={item.name} onPick={pick} /> : null}
      {item && picked ? (
        <div className="gp-step">
          <PickedSummary c={picked} />
          <div className="gp-lens">
            <DurationField label="Main story" field={main} autoFocus />
            <DurationField label="Main + extras" field={extra} />
            <DurationField label="Completionist (100%)" field={full} />
          </div>
          <p className="gp-lens-hint">{pickerHint()?.lengths ?? (picked.times ? "These are IGDB's time-to-beat figures. Change any of them if you know better." : "IGDB has no lengths for this game. Enter them if you know them, or leave them empty.")}</p>
        </div>
      ) : null}
    </Dialog>
  );
}

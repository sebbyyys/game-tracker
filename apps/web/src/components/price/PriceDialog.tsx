import { formatPaid, minorToField, parseMoney } from "@gt/core";
import { useState } from "react";
import { actions, useRunAction } from "../../lib/actions.ts";
import type { Game } from "../../lib/types.ts";
import { Dialog } from "../Dialog.tsx";
import { PriceInputs, useCurrencyChoices } from "./PriceInputs.tsx";

/** "Price paid…": just the amount, focused, so Enter saves. Meant for going down a list of games. */
export function PriceDialog({ game, onClose }: { game: Pick<Game, "id" | "title" | "paidMinor" | "paidCurrency">; onClose: () => void }) {
  const { run, busy } = useRunAction();
  const { preferred, choices } = useCurrencyChoices(game.paidCurrency);
  const [text, setText] = useState(minorToField(game.paidMinor));
  const [code, setCode] = useState(game.paidCurrency);
  const [error, setError] = useState<string | null>(null);

  const clear = async () => {
    if (await run(() => actions.updateGame(game.id, { paidMinor: null }), `Cleared the price paid for ${game.title}.`)) onClose();
  };
  const save = async () => {
    if (busy) return;
    if (!text.trim()) return game.paidMinor === null ? onClose() : clear();
    const r = parseMoney(text);
    if (!r.ok) return setError(r.error);
    const done = await run(
      () => actions.updateGame(game.id, { paidMinor: r.minor, paidCurrency: code ?? preferred }),
      (g) => `Set the price paid for ${g.title} to ${formatPaid(g.paidMinor, g.paidCurrency)}.`,
    );
    if (done) onClose();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Price paid"
      sub={game.title}
      width={420}
      onSubmit={() => void save()}
      footer={
        <>
          {game.paidMinor !== null ? (
            <button type="button" className="btn ghost left" disabled={busy} onClick={() => void clear()}>
              Clear price
            </button>
          ) : null}
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            Save price
          </button>
        </>
      }
    >
      <PriceInputs
        text={text}
        currency={code ?? preferred ?? "GBP"}
        choices={choices}
        error={error}
        autoFocus
        onText={(v) => {
          setText(v);
          setError(null);
        }}
        onCurrency={setCode}
      />
    </Dialog>
  );
}

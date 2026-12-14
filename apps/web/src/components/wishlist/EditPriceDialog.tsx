import { useState } from "react";
import { useRunAction } from "../../lib/actions.ts";
import { Dialog } from "../Dialog.tsx";
import { formatMinor, minorToField, parseMoney, relativeTime } from "./price.ts";
import { setOverride, type WishlistItem } from "./queries.ts";

/** Set a price by hand, or clear it. The checked price stays visible for reference; a manual price always wins and survives price checks. */
export function EditPriceDialog({ item, onClose }: { item: WishlistItem; onClose: () => void }) {
  const { run, busy } = useRunAction();
  const p = item.price;
  const [value, setValue] = useState(minorToField(p.overrideMinor ?? p.currentMinor));
  const [note, setNote] = useState(p.overrideNote ?? "");
  const [error, setError] = useState<string | null>(null);
  const parsed = value.trim() ? parseMoney(value) : null;
  const preview = parsed?.ok ? formatMinor(parsed.minor, p.currency) : null;

  const save = async () => {
    const r = parseMoney(value);
    if (!r.ok) return setError(r.error);
    const done = await run(() => setOverride(item.id, r.minor, note.trim() || null), `Set your price for ${item.title} to ${formatMinor(r.minor, p.currency)}.`);
    if (done) onClose();
  };
  const clear = async () => {
    const done = await run(() => setOverride(item.id, null, null), `Cleared your price for ${item.title}.`);
    if (done) onClose();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Edit price"
      sub={item.title}
      width={440}
      onSubmit={() => void save()}
      footer={
        <>
          {p.overrideMinor != null ? (
            <button type="button" className="btn ghost" disabled={busy} onClick={() => void clear()}>
              Clear override
            </button>
          ) : null}
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            Save
          </button>
        </>
      }
    >
      <div className="wl-ref" aria-label="Checked price">
        {p.currentMinor != null ? (
          <>
            <span>Checked price</span>
            <b>{formatMinor(p.currentMinor, p.currency)}</b>
            <span className="muted">
              {p.store ? `at ${p.store}` : ""}
              {p.checkedAt ? `${p.store ? ", " : ""}${relativeTime(p.checkedAt)}` : ""}
            </span>
          </>
        ) : (
          <span className="muted">{p.checkedAt ? "No store had a price when it was last checked." : "The price hasn't been checked yet."}</span>
        )}
      </div>
      <div className="form-grid">
        <div className="field span2">
          <label htmlFor="wl-price">Your price ({p.currency})</label>
          <input
            id="wl-price"
            className="inp"
            inputMode="decimal"
            autoComplete="off"
            value={value}
            aria-invalid={error ? true : undefined}
            aria-describedby="wl-price-h"
            placeholder="19.99"
            data-autofocus
            onChange={(e) => {
              setValue(e.target.value);
              setError(null);
            }}
          />
          <span id="wl-price-h" className={`hint${error ? " bad" : ""}`} role={error ? "alert" : undefined}>
            {error ?? (preview ? `= ${preview}. Price checks won't replace it.` : "Type 19.99, £19.99 or 19,99. Price checks won't replace it.")}
          </span>
        </div>
        <div className="field span2">
          <label htmlFor="wl-note">Note (optional)</label>
          <input id="wl-note" className="inp" maxLength={200} value={note} placeholder="Where you saw it" onChange={(e) => setNote(e.target.value)} />
        </div>
      </div>
    </Dialog>
  );
}

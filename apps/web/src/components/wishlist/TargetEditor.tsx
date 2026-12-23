import { X } from "lucide-react";
import { useState } from "react";
import { useRunAction } from "../../lib/actions.ts";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../ui.tsx";
import { formatMinor, minorToField, parseMoney } from "./price.ts";
import { setTarget, type WishlistItem } from "./queries.ts";
import { AlertIcon } from "../icons/OwnIcon.tsx";

/** The "Alert me below" field with its Set and Clear buttons. Used in the drawer block and in the row dialog. */
export function TargetEditor({ item, idPrefix = "wl-tgt" }: { item: Pick<WishlistItem, "id" | "title" | "price" | "priceTargetMinor">; idPrefix?: string }) {
  const { run, busy } = useRunAction();
  const cur = item.priceTargetMinor ?? null;
  const currency = item.price.currency;
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  const save = async () => {
    const r = parseMoney(value);
    if (!r.ok) return setError(r.error);
    if (r.minor <= 0) return setError("Enter a price above zero.");
    const done = await run(() => setTarget(item.id, r.minor), `You'll get an alert for ${item.title} below ${formatMinor(r.minor, currency)}.`);
    if (done) {
      setValue("");
      setEditing(false);
    }
  };
  const clear = async () => {
    await run(() => setTarget(item.id, null), `Cleared the price alert for ${item.title}.`);
  };

  const showForm = cur == null || editing;
  return (
    <div className="wl-tgt">
      <h4 id={`${idPrefix}-h`}>Price alert</h4>
      {cur != null ? (
        <div className="wl-tgt-set">
          <span>
            <Icon icon={AlertIcon} size={14} /> Alert below <b>{formatMinor(cur, currency)}</b>
          </span>
          {!editing ? (
            <button type="button" className="btn ghost" onClick={() => { setValue(minorToField(cur)); setEditing(true); }}>
              Change
            </button>
          ) : null}
          <button type="button" className="btn ghost" disabled={busy} aria-label={`Clear price alert for ${item.title}`} onClick={() => void clear()}>
            <Icon icon={X} />
            Clear
          </button>
        </div>
      ) : null}
      {showForm ? (
        <div className="wl-tgt-form">
          <label htmlFor={`${idPrefix}-in`}>Alert me below</label>
          <input
            id={`${idPrefix}-in`}
            className="inp"
            inputMode="decimal"
            autoComplete="off"
            placeholder="15.00"
            value={value}
            aria-invalid={error ? true : undefined}
            aria-describedby={`${idPrefix}-hint`}
            onChange={(e) => {
              setValue(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void save();
              }
            }}
          />
          <button type="button" className="btn" onClick={() => void save()} disabled={busy || !value.trim()}>
            {cur != null ? "Save" : "Set alert"}
          </button>
          <span id={`${idPrefix}-hint`} className={`hint${error ? " bad" : ""}`} role={error ? "alert" : undefined} style={{ flexBasis: "100%" }}>
            {error ?? `Price in ${currency}. You'll get a notification when the best price drops to this or lower.`}
          </span>
        </div>
      ) : null}
    </div>
  );
}

/** The same editor in a dialog, for the row menu. */
export function TargetDialog({ item, onClose }: { item: WishlistItem; onClose: () => void }) {
  return (
    <Dialog open onClose={onClose} title="Price alert" sub={item.title} width={440} footer={<button type="button" className="btn" onClick={onClose}>Done</button>}>
      <TargetEditor item={item} idPrefix="wl-tgtd" />
    </Dialog>
  );
}

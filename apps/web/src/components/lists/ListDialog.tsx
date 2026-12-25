import { Check, ImagePlus, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Dialog } from "../Dialog.tsx";
import { Button, Icon } from "../ui.tsx";

/** Name and note of a list, for a new one and for editing. */
export function ListDialog({ open, title, submit, initial, onSubmit, onClose, onCover }: { open: boolean; title: string; submit: string; initial?: { name: string; note: string | null }; onSubmit: (values: { name: string; note: string | null }) => void; onClose: () => void; onCover?: () => void }) {
  const id = useId();
  const [name, setName] = useState("");
  const [note, setNote] = useState("");

  // Filled when the dialog opens, not on later refetches, so typing is never overwritten.
  useEffect(() => {
    if (!open) return;
    setName(initial?.name ?? "");
    setNote(initial?.note ?? "");
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      width={440}
      onSubmit={() => {
        if (name.trim()) onSubmit({ name: name.trim(), note: note.trim() || null });
      }}
      footer={
        <>
          <button type="button" className="btn ghost" onClick={onClose}>
            <Icon icon={X} />
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={!name.trim()}>
            <Icon icon={Check} />
            {submit}
          </button>
        </>
      }
    >
      <div className="lst-form">
        <div className="field">
          <label htmlFor={`${id}-n`}>Name</label>
          <input id={`${id}-n`} className="inp" value={name} maxLength={120} autoComplete="off" onChange={(e) => setName(e.target.value)} data-autofocus />
        </div>
        <div className="field">
          <label htmlFor={`${id}-o`}>Note (optional)</label>
          <textarea id={`${id}-o`} className="txa" rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        {onCover ? (
          <div>
            <Button icon={ImagePlus} onClick={onCover}>
              Change cover
            </Button>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

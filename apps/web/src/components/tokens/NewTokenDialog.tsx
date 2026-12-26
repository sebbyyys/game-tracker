/** Settings → API and about → "Make a token": name it, then copy it. It is shown this once. */
import { useQueryClient } from "@tanstack/react-query";
import { Copy } from "lucide-react";
import { useId, useRef, useState, type RefObject } from "react";
import { api } from "../../lib/api.ts";
import { copyText } from "../../lib/copy.ts";
import { toast } from "../../lib/undo.ts";
import { Dialog } from "../Dialog.tsx";
import { Button } from "../ui.tsx";
import "../../styles/releases.css";

export const TOKENS_KEY = ["read-tokens"];

/** `run` counts the openings, so each one starts empty. */
export function NewTokenDialog({ open, run, onClose }: { open: boolean; run: number; onClose: () => void }) {
  const submit = useRef(() => {});
  return (
    <Dialog open={open} onClose={onClose} title="Make a token" width={480} onSubmit={() => submit.current()}>
      <Body key={run} submit={submit} onClose={onClose} />
    </Dialog>
  );
}

function Body({ submit, onClose }: { submit: RefObject<() => void>; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  // Held here and nowhere else (not as a query's or a mutation's data), so it is gone once the dialog closes.
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const noteId = useId();

  const make = async () => {
    setBusy(true);
    setError(null);
    try {
      setToken((await api<{ token: string }>("/api/tokens", { method: "POST", json: { name } })).token);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: TOKENS_KEY });
      void qc.invalidateQueries({ queryKey: ["data"] });
    }
  };
  submit.current = () => {
    if (!token && !busy && name.trim()) void make();
  };

  if (!token) {
    return (
      <div className="relcal" key="name">
        <label className="field">
          <span className="lbl">Name</span>
          <input className="inp" value={name} maxLength={40} autoComplete="off" placeholder="Dashboard" onChange={(e) => setName(e.target.value)} />
        </label>
        {error ? (
          <p className="st-err" role="alert">
            {error}
          </p>
        ) : null}
        <div className="relcal-btns">
          <Button type="submit" variant="primary" disabled={busy || !name.trim()}>
            Make token
          </Button>
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </div>
    );
  }

  const copy = async () => {
    if (await copyText(token)) toast("Copied the token.");
    else toast("Couldn't copy. Select the token and copy it yourself.", { tone: "error" });
  };

  // Its own key, so that nothing of the first step is reused and Copy takes the focus.
  return (
    <div className="relcal" key="token">
      <label className="field">
        <span className="lbl">Token</span>
        <input className="inp" readOnly value={token} onFocus={(e) => e.currentTarget.select()} />
      </label>
      <p className="relcal-note" id={noteId}>
        Copy it now. It isn't shown again.
      </p>
      <div className="relcal-btns">
        <Button variant="primary" icon={Copy} autoFocus aria-describedby={noteId} onClick={() => void copy()}>
          Copy
        </Button>
        <Button onClick={onClose}>Done</Button>
      </div>
    </div>
  );
}

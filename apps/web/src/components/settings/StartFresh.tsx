import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2, X } from "lucide-react";
import { useState } from "react";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../ui.tsx";
import { api, BASE } from "../../lib/api.ts";
import { toast } from "../../lib/undo.ts";
import { SRow } from "./common.tsx";

interface Counts {
  games: number;
  completions: number;
  achievements: number;
  lookupItems: number;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Settings › Data: delete everything but the settings, after the server has saved a backup. Not part of the activity log's Undo. */
export function StartFresh() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const counts = useQuery({ queryKey: ["data", "reset-preview"], queryFn: () => api<Counts>("/api/data/reset"), enabled: open });

  const close = () => {
    setOpen(false);
    setText("");
    setErr(null);
  };

  const go = async () => {
    if (text !== "DELETE") return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ result: { backupFile: string; deleted: Counts } }>("/api/data/reset", { method: "POST", json: { confirm: "DELETE" } });
      setSaved(r.result.backupFile);
      close();
      await qc.invalidateQueries({ queryKey: ["data"] });
      toast(`Deleted ${plural(r.result.deleted.games, "game", "games")}. A backup was saved first.`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const c = counts.data;
  return (
    <div className="st-danger">
      <SRow title="Start fresh" help="Deletes every game, completion, achievement and lookup item. Your settings stay. A backup is saved first, so you can restore it from Restore from file.">
        <button type="button" className="btn danger" onClick={() => setOpen(true)}>
          <Icon icon={Trash2} />
          Start fresh…
        </button>
      </SRow>
      {saved ? (
        <p className="st-saved" role="status">
          Everything was deleted. <a href={`${BASE}/api/backups/${encodeURIComponent(saved)}`} download>Download the backup</a> ({saved}).
        </p>
      ) : null}
      <Dialog
        open={open}
        onClose={close}
        title="Start fresh?"
        width={460}
        onSubmit={() => void go()}
        footer={
          <>
            <button type="button" className="btn ghost" onClick={close}>
              <Icon icon={X} />
              Cancel
            </button>
            <button type="submit" className="btn danger" disabled={text !== "DELETE" || busy}>
              <Icon icon={Trash2} />
              Delete everything
            </button>
          </>
        }
      >
        <p>This deletes:</p>
        <ul className="del-list st-del">
          <li>{c ? plural(c.games, "game", "games") : "Your games"}</li>
          <li>{c ? plural(c.completions, "completion", "completions") : "Completions"}</li>
          <li>{c ? plural(c.achievements, "achievement", "achievements") : "Achievements"}</li>
          <li>{c ? plural(c.lookupItems, "lookup item", "lookup items") : "Lookup items"}</li>
        </ul>
        <p className="muted">Play history, your lists, wishlist prices and the activity log go too. Settings stay. A backup is saved first, and this can't be undone from the activity log.</p>
        <label className="st-confirm">
          <span>Type DELETE to confirm</span>
          <input className="inp" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" spellCheck={false} data-autofocus aria-label="Type DELETE to confirm" />
        </label>
        {err ? <p className="st-err" role="alert">{err}</p> : null}
      </Dialog>
    </div>
  );
}


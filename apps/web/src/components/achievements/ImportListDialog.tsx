import { useEffect, useMemo, useRef, useState } from "react";
import { Dialog } from "../Dialog.tsx";
import { api, type Mutation } from "../../lib/api.ts";
import { useRunAction } from "../../lib/actions.ts";
import { useAchievements } from "../../lib/queries.ts";
import { MAX_BYTES, STATE_LABEL, parseList, planRows, type ParseResult } from "./importList.ts";
import "../../styles/ach-one.css";

/** Paste a list or choose a file, check what it would do, then save it to one game in one undoable step. */
/** Every column is optional except name; a blank cell leaves that field unset. */
const TEMPLATE_CSV = [
  "name,description,hidden,unlocked,unlocked on,rarity",
  "First Steps,Finish the tutorial,no,yes,2026-12-01,87.5",
  "Secret Ending,,yes,no,,3.2",
  "Collector,Find every collectible,,,,",
].join("\r\n") + "\r\n";
const TEMPLATE_HREF = `data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE_CSV)}`;

export function ImportListDialog({ open, onClose, gameId, gameTitle }: { open: boolean; onClose: () => void; gameId: number; gameTitle: string }) {
  const existing = useAchievements(gameId);
  const { run, busy } = useRunAction();
  const fileRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [fileErr, setFileErr] = useState<string | null>(null);
  const [skip, setSkip] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    if (open) return;
    setText("");
    setFileErr(null);
    setSkip(new Set());
  }, [open]);

  const parsed = useMemo<ParseResult>(() => parseList(text), [text]);
  const plan = useMemo(() => planRows(parsed.rows, existing.data ?? []), [parsed.rows, existing.data]);
  const key = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
  const chosen = plan.filter((p) => p.state !== "there" && !skip.has(key(p.row.name)));
  const count = (s: string) => plan.filter((p) => p.state === s).length;
  const toggle = (name: string) => setSkip((s) => { const n = new Set(s); if (!n.delete(key(name))) n.add(key(name)); return n; });

  const onFile = async (f: File | undefined) => {
    setFileErr(null);
    if (!f) return;
    if (f.size > MAX_BYTES) return setFileErr(`${f.name} is over 1 MB.`);
    if (!/\.(csv|tsv|txt|json)$/i.test(f.name)) return setFileErr("Choose a .csv, .tsv, .txt or .json file.");
    setText(await f.text());
    setSkip(new Set());
  };

  const save = async () => {
    if (chosen.length === 0) return;
    const r = await run(
      () => api<Mutation<{ created: number; updated: number; unchanged: number }>>(`/api/games/${gameId}/achievements/import`, { method: "POST", json: { rows: chosen.map((p) => p.row) } }),
      (res) => `Imported ${res.created} ${res.created === 1 ? "achievement" : "achievements"}${res.updated ? `, filled ${res.updated} ${res.updated === 1 ? "description" : "descriptions"}` : ""}.`,
    );
    if (r) onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Import achievements"
      sub={`Add a list to ${gameTitle}. Anything already there is left alone; only empty descriptions get filled in.`}
      width={680}
      onSubmit={() => void save()}
      footer={
        <>
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy || chosen.length === 0}>
            {chosen.length ? `Import ${chosen.length}` : "Import"}
          </button>
        </>
      }>
      <div className="ai">
        <div className="field">
          <label htmlFor="ai-text">Paste your list</label>
          <textarea id="ai-text" className="inp ai-text" rows={6} value={text} onChange={(e) => { setText(e.target.value); setSkip(new Set()); }} placeholder={"First win\nWin your first match.\n\nSecret one\nFind the hidden room."} spellCheck={false} data-autofocus />
          <p className="muted ai-help">A name line, then an optional description line, with a blank line between achievements. Or a CSV or TSV with a header (name, description, hidden, unlocked, unlocked on, rarity), or a JSON list.</p>
        </div>
        <div className="ai-file">
          <input ref={fileRef} type="file" accept=".csv,.tsv,.txt,.json,text/*,application/json" className="sr-only" id="ai-file" aria-label="Choose file" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} />
          <button type="button" className="btn" onClick={() => fileRef.current?.click()}>Choose file</button>
          <a className="btn" href={TEMPLATE_HREF} download="achievements-template.csv">Download template</a>
          <span className="muted">.csv, .tsv, .txt or .json, up to 1 MB</span>
        </div>
        {fileErr ? <p className="st-err" role="alert">{fileErr}</p> : null}
        {parsed.errors.length ? (
          <ul className="ai-errs" aria-label="Problems in the list">
            {parsed.errors.slice(0, 8).map((e) => <li key={e}>{e}</li>)}
            {parsed.errors.length > 8 ? <li>and {parsed.errors.length - 8} more.</li> : null}
          </ul>
        ) : null}
        {plan.length > 0 ? (
          <>
            <p className="muted ai-sum" aria-live="polite" data-testid="import-summary">
              {count("new")} new, {count("update")} will update, {count("there")} already there
            </p>
            <div className="ai-tablewrap">
              <table className="table ai-table" aria-label="Preview">
                <thead>
                  <tr><th scope="col">Skip</th><th scope="col">Achievement</th><th scope="col">What happens</th></tr>
                </thead>
                <tbody>
                  {plan.map((p) => (
                    <tr key={key(p.row.name)} data-state={p.state}>
                      <td>
                        <input type="checkbox" className="cb" aria-label={`Skip ${p.row.name}`} disabled={p.state === "there"} checked={p.state === "there" || skip.has(key(p.row.name))} onChange={() => toggle(p.row.name)} />
                      </td>
                      <td>
                        <b>{p.row.name}</b>
                        {p.row.description ? <span className="muted ai-d">{p.row.description}</span> : null}
                      </td>
                      <td>{STATE_LABEL[p.state]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : text.trim() ? <p className="muted">No achievements found in that.</p> : null}
      </div>
    </Dialog>
  );
}

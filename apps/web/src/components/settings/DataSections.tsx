import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../ui.tsx";
import { api, BASE, type Mutation } from "../../lib/api.ts";
import { keys } from "../../lib/queries.ts";
import { toast } from "../../lib/undo.ts";
import { fmtBytes, Section } from "./common.tsx";

const dl = (path: string) => `${BASE}${path}`;

export function BackupSection() {
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const backups = useQuery({ queryKey: keys.backups, queryFn: () => api<{ items: { name: string; date: string; size: number }[] }>("/api/backups") });
  const [running, setRunning] = useState(false);

  const restore = async () => {
    if (!file) return;
    setBusy(true);
    setErr(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const m = await api<Mutation<Record<string, number>>>("/api/restore", { method: "POST", body: fd });
      const c = m.result;
      setFile(null);
      if (fileRef.current) fileRef.current.value = "";
      await qc.invalidateQueries({ queryKey: ["data"] });
      toast(`Restored ${c.games ?? 0} games, ${c.completions ?? 0} completions, ${c.achievements ?? 0} achievements and ${c.lookupItems ?? 0} lookup items.`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const runNow = async () => {
    setRunning(true);
    try {
      const r = await api<{ file: string | null }>("/api/backups/run", { method: "POST" });
      await qc.invalidateQueries({ queryKey: keys.backups });
      toast(r.file ? `Wrote ${r.file}.` : "Nothing to back up yet.");
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setRunning(false);
    }
  };

  return (
    <Section id="backup" title="Backup and restore" help="Your whole tracker in one file. Keep a copy somewhere safe.">
      <div className="st-cards">
        <div className="st-card">
          <h3 className="st-sub">Download backup</h3>
          <p className="muted">Everything: games, history, achievements, lookup list, settings.</p>
          <a className="btn" href={dl("/api/backup")} download>
            <Icon icon={Download} />
            Download backup
          </a>
        </div>
        <div className="st-card">
          <h3 className="st-sub">Restore from file</h3>
          <p className="muted">A .json file from Download backup, or a daily .json.gz.</p>
          <input ref={fileRef} type="file" accept=".json,.gz,.json.gz,application/json,application/gzip" aria-label="Backup file" className="st-file" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setErr(null); }} />
        </div>
      </div>

      <h3 className="st-sub">Daily backups</h3>
      <p className="muted">A backup is written every day and the last 14 are kept.</p>
      {backups.data && backups.data.items.length > 0 ? (
        <table className="ct st-bk">
          <thead>
            <tr><th>Date</th><th>File</th><th className="n">Size</th><th /></tr>
          </thead>
          <tbody>
            {backups.data.items.map((b) => (
              <tr key={b.name}>
                <td>{b.date}</td>
                <td className="muted">{b.name}</td>
                <td className="n num">{fmtBytes(b.size)}</td>
                <td className="n"><a href={dl(`/api/backups/${encodeURIComponent(b.name)}`)} download>Download</a></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted">{backups.isLoading ? "Loading…" : "No daily backups yet."}</p>
      )}
      <div className="st-save" style={{ justifyContent: "flex-start" }}>
        <button type="button" className="btn" disabled={running} onClick={() => void runNow()}>
          Back up now
        </button>
      </div>

      <Dialog
        open={file !== null}
        onClose={() => { setFile(null); setErr(null); if (fileRef.current) fileRef.current.value = ""; }}
        title="Restore from this backup?"
        onSubmit={() => void restore()}
        footer={
          <>
            <button type="button" className="btn ghost" onClick={() => { setFile(null); if (fileRef.current) fileRef.current.value = ""; }}>Cancel</button>
            <button type="submit" className="btn primary" disabled={busy}>
              <Icon icon={Upload} />Replace everything
            </button>
          </>
        }
      >
        <p>This replaces everything in the tracker with the backup from <b>{file?.name}</b>.</p>
        <p className="muted" style={{ marginTop: 8 }}>This can't be undone. Download a backup first if you want to keep the current data.</p>
        {err ? <p className="st-err" role="alert">{err}</p> : null}
      </Dialog>
    </Section>
  );
}

interface Plan {
  dryRun: boolean;
  counts: Record<string, number>;
  hasSettings?: boolean;
  warnings: string[];
  nearDuplicates: { a: string; b: string }[];
  tabs?: string[];
  ignoredColumns?: Record<string, string[]>;
  rowWarnings?: string[];
}

function ImportCard({ title, help, endpoint, field, multiple, accept, withSettings }: { title: string; help: string; endpoint: string; field: string; multiple?: boolean; accept: string; withSettings?: boolean }) {
  const qc = useQueryClient();
  const ref = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [mode, setMode] = useState<"merge" | "replace">("merge");
  const [settings, setSettings] = useState(false);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const send = async (dryRun: boolean) => {
    const fd = new FormData();
    for (const f of files) fd.append(field, f);
    return api<Plan & { created?: Record<string, number>; updated?: { games: number } }>(endpoint, { method: "POST", body: fd, query: { mode, dryRun, settings: withSettings ? settings : undefined } });
  };
  const review = async () => {
    setBusy(true);
    setErr(null);
    try {
      setPlan(await send(true));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const confirm = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await send(false);
      await qc.invalidateQueries({ queryKey: ["data"] });
      const c = r.created ?? {};
      toast(`Imported: ${c.games ?? 0} new games, ${r.updated?.games ?? 0} updated, ${c.achievements ?? 0} achievements, ${c.lookup ?? 0} lookup items.`);
      setPlan(null);
      setFiles([]);
      if (ref.current) ref.current.value = "";
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const c = plan?.counts ?? {};
  const ignored = Object.entries(plan?.ignoredColumns ?? {}).filter(([, v]) => v.length > 0);

  return (
    <div className="st-card">
      <h3 className="st-sub">{title}</h3>
      <p className="muted">{help}</p>
      <input ref={ref} type="file" multiple={multiple} accept={accept} aria-label={title} className="st-file" onChange={(e) => { setFiles([...(e.target.files ?? [])]); setErr(null); }} />
      <div className="st-opts">
        <div className="seg-ctl lg" role="group" aria-label="Import mode" style={{ marginLeft: 0 }}>
          <button type="button" aria-pressed={mode === "merge"} onClick={() => setMode("merge")}>Merge</button>
          <button type="button" aria-pressed={mode === "replace"} onClick={() => setMode("replace")}>Replace</button>
        </div>
        {withSettings ? (
          <label className="check">
            <input type="checkbox" checked={settings} onChange={(e) => setSettings(e.target.checked)} />
            Include settings
          </label>
        ) : null}
      </div>
      <p className="hint">{mode === "merge" ? "Merge adds new games and updates matching ones." : "Replace deletes everything first, then imports the file."}</p>
      {err && !plan ? <p className="st-err" role="alert">{err}</p> : null}
      <button type="button" className="btn" disabled={files.length === 0 || busy} onClick={() => void review()}>
        <Icon icon={Upload} />Review import
      </button>

      <Dialog
        open={plan !== null}
        onClose={() => { setPlan(null); setErr(null); }}
        title="Import plan"
        sub={`${files.map((f) => f.name).join(", ")} · ${mode === "merge" ? "merge" : "replace everything"}`}
        width={560}
        onSubmit={() => void confirm()}
        footer={
          <>
            <button type="button" className="btn ghost" onClick={() => setPlan(null)}>Cancel</button>
            <button type="submit" className="btn primary" disabled={busy}>{mode === "replace" ? "Replace and import" : "Import"}</button>
          </>
        }
      >
        <div className="st-plan">
          {[["Backlog", c.backlog], ["Playing", c.playing], ["Completed", c.completed], ["Achievements", c.achievements], ["Lookup", c.lookup]].map(([l, n]) => (
            <div key={l as string}><b className="num">{n ?? 0}</b><span>{l}</span></div>
          ))}
        </div>
        {mode === "replace" ? <p className="st-err">Replace removes all current games first.</p> : null}
        {withSettings && plan?.hasSettings ? <p className="muted">The file has settings{settings ? "; they will be imported." : "; they will be left alone."}</p> : null}
        {plan && plan.nearDuplicates.length > 0 ? (
          <>
            <h4 className="st-sub">Possible duplicates (kept separate)</h4>
            <ul className="st-list">{plan.nearDuplicates.map((d, i) => <li key={i}>{d.a} and {d.b}</li>)}</ul>
          </>
        ) : null}
        {plan && plan.warnings.length > 0 ? (
          <>
            <h4 className="st-sub">Warnings</h4>
            <ul className="st-list">{plan.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
          </>
        ) : null}
        {plan?.rowWarnings && plan.rowWarnings.length > 0 ? (
          <>
            <h4 className="st-sub">Skipped rows and unreadable values</h4>
            <ul className="st-list">{plan.rowWarnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
          </>
        ) : null}
        {ignored.length > 0 ? (
          <>
            <h4 className="st-sub">Ignored columns</h4>
            <ul className="st-list">{ignored.map(([tab, cols]) => <li key={tab}><b>{tab}:</b> {cols.join(", ")}</li>)}</ul>
          </>
        ) : null}
        {plan && !plan.warnings.length && !plan.nearDuplicates.length && !plan.rowWarnings?.length ? <p className="muted">No warnings.</p> : null}
        {err ? <p className="st-err" role="alert">{err}</p> : null}
      </Dialog>
    </div>
  );
}

export function ImportSection() {
  return (
    <Section id="import" title="Import" help="Bring in data from the old spreadsheet. You see a plan first and nothing changes until you confirm.">
      <div className="st-cards">
        <ImportCard title="seed-data.json" help="The JSON export of the spreadsheet." endpoint="/api/import/seed" field="file" accept=".json,application/json" withSettings />
        <ImportCard title="Sheet export" help="One .xlsx file, or one .csv per tab (named after the tab)." endpoint="/api/import/sheet" field="files" multiple accept=".xlsx,.csv" />
      </div>
    </Section>
  );
}

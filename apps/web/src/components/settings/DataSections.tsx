import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CheckCircle2, Download, FileArchive, ListChecks, ShieldCheck, TriangleAlert, Upload } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { MAX_RESTORE_BYTES, pluralize, RESTORE_TOO_LARGE } from "@gt/core";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../ui.tsx";
import { api, BASE, type Mutation } from "../../lib/api.ts";
import { keys } from "../../lib/queries.ts";
import { toast } from "../../lib/undo.ts";
import { PlayniteImport } from "../playnite/PlayniteImport.tsx";
import { StartFresh } from "./StartFresh.tsx";
import { fmtBytes, Section, SRow } from "./common.tsx";
import { Fold } from "./Fold.tsx";

const dl = (path: string) => `${BASE}${path}`;

interface BackupCheck {
  id: number;
  file: string;
  checkedAt: string;
  ok: boolean;
  status: "passed" | "failed" | "skipped";
  detail: string;
}

/** "03:05, 14 Dec" in the browser's time zone. */
const checkTime = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}, ${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;
};

/** "14 kept, tested OK" on the folded daily backups. */
const dailyStatus = (kept: number | undefined, last: BackupCheck | undefined) =>
  kept === undefined ? undefined : `${kept} kept${last?.status === "passed" ? ", tested OK" : last?.status === "failed" ? ", restore test failed" : ""}`;

/** The daily backup files, newest first. */
export const useBackups = () => useQuery({ queryKey: keys.backups, queryFn: () => api<{ items: { name: string; date: string; size: number }[] }>("/api/backups") });

export function BackupSection() {
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const backups = useBackups();
  const [running, setRunning] = useState(false);
  const checks = useQuery({ queryKey: ["data", "backup-checks"], queryFn: () => api<{ items: BackupCheck[] }>("/api/backup/checks") });
  const [testing, setTesting] = useState(false);
  const last = checks.data?.items[0];

  const testNow = async () => {
    setTesting(true);
    try {
      const c = await api<BackupCheck>("/api/backup/test", { method: "POST" });
      await qc.invalidateQueries({ queryKey: ["data", "backup-checks"] });
      toast(c.status === "passed" ? "The latest backup restores correctly." : c.detail, { tone: c.status === "failed" ? "error" : undefined });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setTesting(false);
    }
  };

  const restore = async () => {
    if (!file) return;
    // Said here too: a server that refuses a large upload part way often only shows as a failed request.
    if (file.size > MAX_RESTORE_BYTES) return setErr(RESTORE_TOO_LARGE);
    setBusy(true);
    setErr(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const m = await api<Mutation<Record<string, number> & { pictures: { restored: number; skipped: number } }>>("/api/restore", { method: "POST", body: fd });
      const c = m.result;
      setFile(null);
      if (fileRef.current) fileRef.current.value = "";
      await qc.invalidateQueries({ queryKey: ["data"] });
      const { restored, skipped } = c.pictures;
      const pictures = restored > 0 ? ` ${restored} ${restored === 1 ? "picture" : "pictures"} came back.` : "";
      toast(`Restored ${pluralize(c.games ?? 0, "game")}, ${pluralize(c.completions ?? 0, "completion")}, ${pluralize(c.achievements ?? 0, "achievement")} and ${pluralize(c.lookupItems ?? 0, "lookup item")}.${pictures}`);
      if (skipped > 0) toast(`${skipped === 1 ? "1 picture was" : `${skipped} pictures were`} left out: missing from the ZIP, not readable or not saved.`, { tone: "error" });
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
      <SRow title="Back up data" help="Games, history, achievements, lookup list and settings in one file. Not your own pictures.">
        <a className="btn" href={dl("/api/backup")} download>
          <Icon icon={Download} />
          Back up data
        </a>
      </SRow>
      <SRow title="Back up everything" help="A ZIP with spreadsheet files (CSV), a full backup and your own pictures. It can be restored as it is. Accounts, passwords and keys are never in it.">
        <a className="btn" href={dl("/api/export.zip")} download>
          <Icon icon={FileArchive} />
          Back up everything
        </a>
      </SRow>
      <SRow title="Restore from file" help="A .zip from Back up everything, a .json from Back up data, or a daily .json.gz. You confirm before anything is replaced.">
        <input ref={fileRef} type="file" accept=".zip,.json,.gz,.json.gz,application/zip,application/json,application/gzip" aria-label="Backup file" className="st-file" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setErr(null); }} />
      </SRow>
      <Fold title="Daily backups" status={dailyStatus(backups.data?.items.length, last)} tone={last?.status === "failed" ? "bad" : undefined} defaultOpen={last?.status === "failed"} openOnLink>
        <SRow title="Automatic backups" help="A backup is written every day and the last 14 are kept. Your own pictures aren't in them.">
          <button type="button" className="btn" disabled={running} onClick={() => void runNow()}>
            Back up now
          </button>
        </SRow>
        <SRow
          title="Restore test"
          help="After each daily backup the file is unpacked and restored in a trial run that is always undone, to prove it works. Failures send a notification."
        >
          <button type="button" className="btn" disabled={testing} onClick={() => void testNow()}>
            <Icon icon={ShieldCheck} />
            Test latest backup now
          </button>
        </SRow>
        {last ? (
          <p className={`st-check ${last.status}`} role="status">
            <Icon icon={last.status === "passed" ? CheckCircle2 : TriangleAlert} />
            <span>
              <b>Last restore test: {last.status} {checkTime(last.checkedAt)}</b>
              {last.status === "passed" ? "" : `. ${last.detail}`}
            </span>
          </p>
        ) : (
          <p className="muted st-none">{checks.isLoading ? "Loading…" : "No restore test has run yet."}</p>
        )}
        {backups.data && backups.data.items.length > 0 ? (
          <table className="table st-bk">
            <thead>
              <tr><th>Date</th><th>File</th><th className="n">Size</th><th /></tr>
            </thead>
            <tbody>
              {backups.data.items.map((b) => (
                <tr key={b.name}>
                  <td>{b.date}</td>
                  <td className="muted st-fname">{b.name}</td>
                  <td className="n">{fmtBytes(b.size)}</td>
                  <td className="n"><a href={dl(`/api/backups/${encodeURIComponent(b.name)}`)} download>Download</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted st-none">{backups.isLoading ? "Loading…" : "No daily backups yet."}</p>
        )}
      </Fold>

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
        <p className="muted" style={{ marginTop: 8 }}>This can't be undone. Use Back up everything first if you want to keep the current data and pictures.</p>
        {err ? <p className="st-err" role="alert">{err}</p> : null}
      </Dialog>
    </Section>
  );
}

export function DataCheckSection() {
  return (
    <section id="data-check" className="pn st-sec" aria-label="Check my data">
      <SRow title="Check my data" help="Lists games with something missing or wrong, such as no length, a likely duplicate or a date in the future.">
        <Link to="/data-check" className="btn">
          <Icon icon={ListChecks} />
          Check my data
        </Link>
      </SRow>
    </section>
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

function ImportCard({ title, status, help, endpoint, field, multiple, accept, withSettings, extra }: { title: string; status: string; help: string; endpoint: string; field: string; multiple?: boolean; accept: string; withSettings?: boolean; extra?: ReactNode }) {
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
      toast(`Imported: ${pluralize(c.games ?? 0, "new game")}, ${r.updated?.games ?? 0} updated, ${pluralize(c.achievements ?? 0, "achievement")}, ${pluralize(c.lookup ?? 0, "lookup item")}.`);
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
    <Fold title={title} status={status} openOnLink>
      <div className="st-block">
        <p className="muted">{help}</p>
        {extra}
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
              <h4 className="st-sub2">Possible duplicates (kept separate)</h4>
              <ul className="st-list">{plan.nearDuplicates.map((d, i) => <li key={i}>{d.a} and {d.b}</li>)}</ul>
            </>
          ) : null}
          {plan && plan.warnings.length > 0 ? (
            <>
              <h4 className="st-sub2">Warnings</h4>
              <ul className="st-list">{plan.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
            </>
          ) : null}
          {plan?.rowWarnings && plan.rowWarnings.length > 0 ? (
            <>
              <h4 className="st-sub2">Skipped rows and unreadable values</h4>
              <ul className="st-list">{plan.rowWarnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
            </>
          ) : null}
          {ignored.length > 0 ? (
            <>
              <h4 className="st-sub2">Ignored columns</h4>
              <ul className="st-list">{ignored.map(([tab, cols]) => <li key={tab}><b>{tab}:</b> {cols.join(", ")}</li>)}</ul>
            </>
          ) : null}
          {plan && !plan.warnings.length && !plan.nearDuplicates.length && !plan.rowWarnings?.length ? <p className="muted">No warnings.</p> : null}
          {err ? <p className="st-err" role="alert">{err}</p> : null}
        </Dialog>
      </div>
    </Fold>
  );
}

const CSV_TEMPLATES: [label: string, file: string][] = [
  ["Backlog", "backlog.csv"],
  ["Now Playing", "now-playing.csv"],
  ["Completed", "completed.csv"],
  ["Achievements", "achievements.csv"],
  ["Lookup", "lookup.csv"],
];

function TemplateLinks() {
  return (
    <div className="st-template">
      <a className="btn" href={dl("/api/import/template.xlsx")} download>
        <Icon icon={Download} />
        Download Excel template
      </a>
      <p className="hint">Fill in the tabs you need, delete the example rows, then import it here.</p>
      <p className="hint st-template-csv">
        CSV templates:{" "}
        {CSV_TEMPLATES.map(([label, file], i) => (
          <span key={file}>
            {i > 0 ? ", " : ""}
            <a href={dl(`/api/import/template/${file}`)} download>{label}</a>
          </span>
        ))}
      </p>
    </div>
  );
}

export function ImportSection() {
  return (
    <Section id="import" title="Import" help="Bring in data from the old spreadsheet or a list of your games. You see a plan first and nothing changes until you confirm.">
      <div className="st-folds">
        <ImportCard title="seed-data.json" status="Old spreadsheet" help="The JSON export of the spreadsheet." endpoint="/api/import/seed" field="file" accept=".json,application/json" withSettings />
        <ImportCard title="Sheet export" status="CSV or Excel" help="One .xlsx file, or one .csv per tab (named after the tab)." endpoint="/api/import/sheet" field="files" multiple accept=".xlsx,.csv" extra={<TemplateLinks />} />
      </div>
      <div className="st-folds">
        <Fold title="Import a game library" status="Heroic, Lutris, Playnite" openOnLink>
          <PlayniteImport />
        </Fold>
      </div>
    </Section>
  );
}

export function StartFreshSection() {
  return (
    <section id="start-fresh" className="pn st-sec" aria-label="Start fresh">
      <StartFresh />
    </section>
  );
}

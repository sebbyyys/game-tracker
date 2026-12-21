import { useQueryClient } from "@tanstack/react-query";
import { Copy, Trash2 } from "lucide-react";
import { useState } from "react";
import { api, type Mutation } from "../../lib/api.ts";
import { useSettings } from "../../lib/queries.ts";
import { useTimeOverview, type TimeLink, type TimeSource } from "../../lib/time.ts";
import { toast } from "../../lib/undo.ts";
import { GamePicker } from "../achievements/GamePicker.tsx";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../ui.tsx";
import "../../styles/time-sources.css";
import { Section } from "./common.tsx";

const KIND_NAME: Record<string, string> = { prism: "Prism Launcher", playnite: "Playnite", mcserver: "Minecraft server", generic: "Custom" };
const ago = (iso: string | null) => {
  if (!iso) return "Never reported";
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (m < 1) return "Just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)} days ago`;
};
const minText = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`);

/** The command or script to paste, with a Copy button. */
export function CodeCopy({ label, code }: { label: string; code: string }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      toast(`Copied the ${label.toLowerCase()}.`);
    } catch {
      toast("Couldn't copy. Select the text and copy it yourself.", { tone: "error" });
    }
  };
  return (
    <div className="ts-code">
      <div className="ts-code-h">
        <span>{label}</span>
        <button type="button" className="btn ts-sm" onClick={() => void copy()} aria-label={`Copy the ${label.toLowerCase()}`}>
          <Icon icon={Copy} /> Copy
        </button>
      </div>
      <pre tabIndex={0}><code>{code}</code></pre>
    </div>
  );
}

const TOKEN = "YOUR_API_TOKEN";
export const prismShell = (url: string, event: "start" | "stop") =>
  `curl -fsS -X POST "${url}/api/time/report" -H "Authorization: Bearer ${TOKEN}" -H "Content-Type: application/json" -d "{\\"source\\":\\"Prism\\",\\"kind\\":\\"prism\\",\\"key\\":\\"$INST_NAME\\",\\"event\\":\\"${event}\\"}"`;
export const prismPowerShell = (url: string, event: "start" | "stop") =>
  `powershell -NoProfile -Command "Invoke-RestMethod -Method Post -Uri '${url}/api/time/report' -Headers @{Authorization='Bearer ${TOKEN}'} -ContentType 'application/json' -Body (@{source='Prism';kind='prism';key=$env:INST_NAME;event='${event}'} | ConvertTo-Json)"`;
export const playniteScript = (url: string) => `function OnGameStopped {
    param($evnArgs)
    $game = $evnArgs.Game
    $body = @{
        source = 'Playnite'
        kind = 'playnite'
        key = [string]$game.Id
        name = $game.Name
        totalMin = [math]::Floor($game.Playtime / 60)
    } | ConvertTo-Json
    Invoke-RestMethod -Method Post -Uri '${url}/api/time/report' -Headers @{ Authorization = 'Bearer ${TOKEN}' } -ContentType 'application/json' -Body $body | Out-Null
}`;

/** Settings, Time sources: where play time from other launchers comes from, which keys are linked, and how to set each one up. */
export function TimeSourcesSection() {
  const q = useTimeOverview();
  const qc = useQueryClient();
  const settings = useSettings();
  const [removing, setRemoving] = useState<TimeSource | null>(null);
  const [pick, setPick] = useState<Record<number, number | null>>({});
  const [busy, setBusy] = useState(false);
  const d = q.data;
  const url = (d?.appUrl ?? new URL(".", document.baseURI).href).replace(/\/$/, "");
  const mode = settings.data?.steam.playtimeSync ?? "ask";
  const refresh = () => qc.invalidateQueries({ queryKey: ["data"] });

  const toggle = async (s: TimeSource) => {
    try {
      await api(`/api/time/sources/${s.id}`, { method: "PATCH", json: { enabled: !s.enabled } });
      await refresh();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  };
  const remove = async () => {
    if (!removing) return;
    setBusy(true);
    try {
      await api(`/api/time/sources/${removing.id}`, { method: "DELETE" });
      await refresh();
      toast(`Removed ${removing.name}. Time already added to games stays.`);
      setRemoving(null);
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  const link = async (l: TimeLink, body: { gameId?: number | null; ignored?: boolean }) => {
    try {
      const m = await api<Mutation<{ addedMin: number }>>(`/api/time/links/${l.id}`, { method: "PATCH", json: body });
      await refresh();
      const added = m.result.addedMin;
      toast(body.ignored ? `Ignoring ${l.displayName}.` : body.ignored === false ? `No longer ignoring ${l.displayName}.` : added > 0 ? `Linked ${l.displayName} and added ${minText(added)}.` : `Linked ${l.displayName}.`, m.activityId ? { activityId: m.activityId } : {});
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  };
  const unlinked = (d?.links ?? []).filter((l) => !l.gameId && !l.ignored);
  const linked = (d?.links ?? []).filter((l) => l.gameId || l.ignored);

  return (
    <Section id="time" title="Time sources" help="Play time from launchers and servers other than Steam: Prism, Playnite, a Minecraft server, or anything that can send a web request. It is added to your runs the way Steam's play time is.">
      {q.isError ? (
        <p className="st-err" role="alert">{(q.error as Error).message}</p>
      ) : !d ? (
        <p className="muted">Loading…</p>
      ) : (
        <>
          <p className="ts-note">
            Linked time follows the Steam play time setting (now: {mode === "ask" ? "ask first" : mode === "auto" ? "start games automatically" : "off, except the session timer"}). A completed game asks whether to continue its run or start a new one.
          </p>

          <h3 className="st-sub">Your sources</h3>
          {d.sources.length === 0 ? (
            <p className="muted">None yet. A source appears here the first time it reports, or after you set one up below and play something.</p>
          ) : (
            <ul className="ts-list" aria-label="Time sources">
              {d.sources.map((s) => (
                <li key={s.id} className="ts-item">
                  <div className="ts-item-t">
                    <strong>{s.name}</strong>
                    <span className="muted">{KIND_NAME[s.kind] ?? s.kind}. {ago(s.lastReportAt)}. {s.linkCount} {s.linkCount === 1 ? "key" : "keys"}.</span>
                  </div>
                  <label className="check ts-toggle">
                    <input type="checkbox" checked={s.enabled} onChange={() => void toggle(s)} aria-label={`${s.name} is on`} />
                    <span>On</span>
                  </label>
                  <button type="button" className="ibtn2" aria-label={`Remove ${s.name}`} title={`Remove ${s.name}`} onClick={() => setRemoving(s)}>
                    <Icon icon={Trash2} />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <h3 className="st-sub">Keys waiting for a game</h3>
          {unlinked.length === 0 ? (
            <p className="muted">Nothing waiting. A new instance, game or player shows up here after its first report.</p>
          ) : (
            <ul className="ts-list" aria-label="Keys waiting for a game">
              {unlinked.map((l) => (
                <li key={l.id} className="ts-item ts-link">
                  <div className="ts-item-t">
                    <strong>{l.displayName}</strong>
                    <span className="muted">{l.sourceName}{l.pendingMin > 0 ? `. ${minText(l.pendingMin)} kept until you link it` : ""}</span>
                  </div>
                  <div className="ts-pick">
                    <GamePicker label={`Game for ${l.displayName}`} value={pick[l.id] ?? null} onChange={(id) => setPick((p) => ({ ...p, [l.id]: id }))} />
                  </div>
                  <button type="button" className="btn primary ts-sm" disabled={!pick[l.id]} onClick={() => void link(l, { gameId: pick[l.id] ?? null })}>
                    Link
                  </button>
                  <button type="button" className="btn ghost ts-sm" onClick={() => void link(l, { ignored: true })}>
                    Ignore key
                  </button>
                </li>
              ))}
            </ul>
          )}

          {linked.length ? (
            <>
              <h3 className="st-sub">Linked keys</h3>
              <ul className="ts-list" aria-label="Linked keys">
                {linked.map((l) => (
                  <li key={l.id} className="ts-item">
                    <div className="ts-item-t">
                      <strong>{l.displayName}</strong>
                      <span className="muted">{l.sourceName}. {l.ignored ? "Ignored" : `Adds to ${l.gameTitle ?? "a game"}`}</span>
                    </div>
                    {l.ignored ? (
                      <button type="button" className="btn ts-sm" onClick={() => void link(l, { ignored: false })}>Stop ignoring</button>
                    ) : (
                      <button type="button" className="btn ts-sm" onClick={() => void link(l, { gameId: null })}>Unlink</button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          ) : null}

          <h3 className="st-sub">Set up a source</h3>
          <p className="ts-note">
            Each setup sends reports to <code>{url}/api/time/report</code>. Replace <code>{TOKEN}</code> with the <code>API_TOKEN</code> from the server's .env (it is never shown here). Keys show up above after the first report.
          </p>
          <div className="ts-cards">
            <article className="ts-card" aria-labelledby="ts-prism">
              <h4 id="ts-prism">Prism Launcher</h4>
              <p>In the instance's Settings, Custom commands, tick Override global settings and paste these. The instance name is the key.</p>
              <CodeCopy label="Pre-launch command (Linux and macOS)" code={prismShell(url, "start")} />
              <CodeCopy label="Post-exit command (Linux and macOS)" code={prismShell(url, "stop")} />
              <CodeCopy label="Pre-launch command (Windows)" code={prismPowerShell(url, "start")} />
              <CodeCopy label="Post-exit command (Windows)" code={prismPowerShell(url, "stop")} />
            </article>
            <article className="ts-card" aria-labelledby="ts-playnite">
              <h4 id="ts-playnite">Playnite</h4>
              <p>In Playnite, open Settings, Scripting and paste this into the global script. Each time a game stops it reports that game's total play time.</p>
              <CodeCopy label="Playnite script" code={playniteScript(url)} />
            </article>
            <article className="ts-card" aria-labelledby="ts-mc">
              <h4 id="ts-mc">Minecraft server</h4>
              {d.minecraftConfigured ? (
                <p>On. The server reads each player's stats file every hour. Players show up above as keys; link each one to your Minecraft game.</p>
              ) : (
                <p>Mount the server's <code>world/stats</code> folder read-only into this app and set <code>MC_STATS_DIR</code> to where it lands, then restart. Each player becomes a key to link. The step-by-step is in docs/time-sources.md.</p>
              )}
            </article>
            <article className="ts-card" aria-labelledby="ts-other">
              <h4 id="ts-other">Anything else</h4>
              <p>Send a total or a start and stop from any script. Every game also has a Start timer button.</p>
              <CodeCopy label="Example (lifetime total)" code={`curl -X POST "${url}/api/time/report" -H "Authorization: Bearer ${TOKEN}" -H "Content-Type: application/json" -d '{"source":"My launcher","key":"celeste","name":"Celeste","totalMin":120}'`} />
            </article>
          </div>

          <Dialog open={removing != null} onClose={() => setRemoving(null)} title={`Remove ${removing?.name ?? "this source"}?`} width={440} onSubmit={() => void remove()}
            footer={
              <>
                <button type="button" className="btn ghost" onClick={() => setRemoving(null)}>Cancel</button>
                <button type="submit" className="btn danger" disabled={busy}>Remove source</button>
              </>
            }
          >
            <p>This removes the source and its keys. Time already added to your games stays. The source comes back, unlinked, if it reports again.</p>
          </Dialog>
        </>
      )}
    </Section>
  );
}

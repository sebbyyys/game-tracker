import { useQueryClient } from "@tanstack/react-query";
import { Copy, Trash2 } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { similarTitleKey } from "@gt/core";
import { api, type Mutation } from "../../lib/api.ts";
import { useGameIndex, useSettings } from "../../lib/queries.ts";
import { fetchCounting, useTimeOverview, type CountOption, type CountRef, type TimeLink, type TimeSource } from "../../lib/time.ts";
import { useOs } from "../../lib/os.ts";
import { toast } from "../../lib/undo.ts";
import { GamePicker } from "../achievements/GamePicker.tsx";
import { Dialog } from "../Dialog.tsx";
import { KIND_SEES, prismAndServer, PrismVsServer, TimeFromSelect } from "../time/TimeFrom.tsx";
import { Icon } from "../ui.tsx";
import "../../styles/time-sources.css";
import { Section, SectionLink, SRow } from "./common.tsx";
import { Fold } from "./Fold.tsx";

const KIND_NAME: Record<string, string> = { prism: "Prism Launcher", heroic: "Heroic", lutris: "Lutris", playnite: "Playnite", mcserver: "Minecraft server", generic: "Custom" };
/** A title as compared with a key's name: case, accents and punctuation don't matter. */
const loose = (title: string) => similarTitleKey(title.replace(/[™®©'’]/g, ""));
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
/** One kind of source to set up: folded, with whether it is sending, and opened one at a time. */
function SourceRow({ id, title, status, children }: { id: string; title: string; status: { text: string; on: boolean }; children: ReactNode }) {
  return (
    <article className="ts-src" aria-labelledby={id}>
      <Fold title={<h4 id={id}>{title}</h4>} status={status.text} tone={status.on ? "on" : undefined} name="ts-src">
        {children}
      </Fold>
    </article>
  );
}

/** Settings, Time sources: where play time from other launchers comes from, which keys are linked, and how to set each one up. */
export function TimeSourcesSection() {
  const q = useTimeOverview();
  const qc = useQueryClient();
  const settings = useSettings();
  const [removing, setRemoving] = useState<TimeSource | null>(null);
  const [pick, setPick] = useState<Record<number, number | null>>({});
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<{ link: TimeLink; gameId: number; title: string; options: CountOption[]; from: CountRef } | null>(null);
  const [asking, setAsking] = useState(false);
  const [os, setOs] = useOs();
  const games = useGameIndex();
  // A key is prefilled when exactly one tracked game has its title; linking is still your click.
  const sameTitle = useMemo(() => {
    const by = new Map<string, number[]>();
    for (const g of games.data ?? []) by.set(loose(g.title), [...(by.get(loose(g.title)) ?? []), g.id]);
    return (name: string) => {
      const ids = loose(name) ? by.get(loose(name)) : undefined;
      return ids?.length === 1 ? ids[0]! : null;
    };
  }, [games.data]);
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
  const link = async (l: TimeLink, body: { gameId?: number | null; ignored?: boolean; from?: CountRef }) => {
    try {
      const m = await api<Mutation<{ addedMin: number; skippedMin: number; countsFrom: string | null }>>(`/api/time/links/${l.id}`, { method: "PATCH", json: body });
      await refresh();
      const { addedMin, skippedMin, countsFrom } = m.result;
      const done = addedMin > 0 ? `Linked ${l.displayName} and added ${minText(addedMin)}.` : `Linked ${l.displayName}.`;
      const left = skippedMin <= 0 ? "" : countsFrom ? ` ${minText(skippedMin)} wasn't added: time for this game comes from ${countsFrom}.` : ` ${minText(skippedMin)} was left out, as another source had already added it.`;
      toast(body.ignored ? `Ignoring ${l.displayName}.` : body.ignored === false ? `No longer ignoring ${l.displayName}.` : body.gameId === null ? `Unlinked ${l.displayName}.` : done + left, m.activityId ? { activityId: m.activityId } : {});
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  };
  /** Links a key, first asking which source should count when the game already has another one. */
  const startLink = async (l: TimeLink, gameId: number) => {
    setBusy(true);
    try {
      const c = await fetchCounting(gameId);
      const on = d?.sources.some((s) => s.id === l.sourceId && s.enabled);
      if (on && c.counting !== null && !c.options.some((o) => o.from === l.sourceId)) {
        const options = [...c.options, { from: l.sourceId, kind: l.sourceKind, name: l.sourceName }];
        const prism = prismAndServer(options) ? options.find((o) => o.kind === "prism") : undefined;
        setAsk({ link: l, gameId, title: games.data?.find((g) => g.id === gameId)?.title ?? "this game", options, from: prism?.from ?? c.counting });
        setAsking(true);
      } else await link(l, { gameId });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  const answer = async () => {
    if (!ask) return;
    setBusy(true);
    await link(ask.link, { gameId: ask.gameId, from: ask.from });
    setAsking(false);
    setBusy(false);
  };
  const unlinked = (d?.links ?? []).filter((l) => !l.gameId && !l.ignored);
  const linked = (d?.links ?? []).filter((l) => l.gameId || l.ignored);
  const sourceStatus = (...kinds: string[]) => {
    const mine = (d?.sources ?? []).filter((s) => kinds.includes(s.kind));
    if (!mine.length) return { text: "Not set up", on: false };
    const on = mine.filter((s) => s.enabled);
    if (!on.length) return { text: "Off", on: false };
    const last = on.flatMap((s) => s.lastReportAt ?? []).sort().at(-1);
    return { text: last ? `On, synced ${ago(last).toLowerCase()}` : "On", on: true };
  };
  // A mounted stats folder is on before its first report.
  const mc = d?.minecraftConfigured && !d.sources.some((s) => s.kind === "mcserver") ? { text: "On", on: true } : sourceStatus("mcserver");

  return (
    <Section id="time" title="Time sources" help="Play time from launchers and servers other than Steam: Prism, Heroic, Lutris, a Minecraft server, or anything that can send a web request. It is added to your runs the way Steam's play time is.">
      {q.isError ? (
        <p className="st-err" role="alert">{(q.error as Error).message}</p>
      ) : !d ? (
        <p className="muted">Loading…</p>
      ) : (
        <>
          <p className="ts-note">
            Linked time follows the Steam play time setting (now: {mode === "ask" ? "ask first" : mode === "auto" ? "start games automatically" : "off, except the session timer"}). A completed game asks whether to continue its run or start a new one.
          </p>

          <h3 className="st-sub">Set up a source</h3>
          <SRow title="This computer runs" help="Shows only the steps you need.">
            <div className="seg-ctl" role="group" aria-label="This computer runs">
              <button type="button" aria-pressed={os === "linux"} onClick={() => setOs("linux")}>Linux &amp; Mac</button>
              <button type="button" aria-pressed={os === "windows"} onClick={() => setOs("windows")}>Windows</button>
            </div>
          </SRow>
          <p className="ts-note">
            Reports go to <code>{url}/api/time/report</code>. Where a command has <code>{TOKEN}</code>, replace it with the <code>API_TOKEN</code> from the server's .env (it is never shown here). Keys show up under Keys waiting for a game after the first report.
          </p>
          <div className="ts-srcs">
            {os === "linux" ? (
              <SourceRow key="linux" id="ts-launchers" title="Prism, Heroic and Lutris" status={sourceStatus("prism", "heroic", "lutris")}>
                <p>A small script reads the play time Prism, Heroic and Lutris keep (Epic, GOG and Amazon games too) and sends it here, and when your Steam games were played. It needs Python 3. Run these on the gaming PC, in this order.</p>
                <CodeCopy label="Download command" code={`curl -fsSLO "${url}/gt-launchers.py"`} />
                <CodeCopy label="Setup command" code="python3 gt-launchers.py setup" />
                <CodeCopy label="Trial run command (sends nothing)" code="python3 gt-launchers.py sync --dry-run" />
                <CodeCopy label="Live mode command (recommended)" code="python3 gt-launchers.py install-live" />
                <p>Live mode sends new time within a minute or two of closing a game. Steam's totals stay the only source of its hours: its log only says when you played.</p>
                <CodeCopy label="Timer command instead (every 10 minutes)" code="python3 gt-launchers.py install-timer" />
                <p>For the time of day on Steam days already logged, run <code>python3 gt-launchers.py fill-hours</code> once.</p>
                <p>Setup asks for this app's address (<code>{url}</code>) and the API token. Hours from before you set it up aren't added. To bring in your games with their totals, use the script's <code>export</code> command and Settings, Backup and import.</p>
                <p>In Prism's settings, <b>Record time spent playing instances</b> must be on. If Prism is in an unusual place, run <code>python3 gt-launchers.py setup --prism FOLDER</code>.</p>
                <p>Already using the script or Prism's commands? Download it again, then run the live mode or timer command again. Prism's old commands can go: once the script reports an instance, they no longer count.</p>
                <details className="ts-without">
                  <summary>Without the script: Prism Launcher</summary>
                  <p>In the instance's Settings, Custom commands, tick Override global settings and paste these. The instance name is the key.</p>
                  <CodeCopy label="Pre-launch command (Linux and macOS)" code={prismShell(url, "start")} />
                  <CodeCopy label="Post-exit command (Linux and macOS)" code={prismShell(url, "stop")} />
                </details>
              </SourceRow>
            ) : (
              <SourceRow key="windows" id="ts-prism" title="Prism Launcher" status={sourceStatus("prism")}>
                <p>In the instance's Settings, Custom commands, tick Override global settings and paste these. The instance name is the key.</p>
                <CodeCopy label="Pre-launch command (Windows)" code={prismPowerShell(url, "start")} />
                <CodeCopy label="Post-exit command (Windows)" code={prismPowerShell(url, "stop")} />
              </SourceRow>
            )}
            <SourceRow id="ts-mc" title="Minecraft server" status={mc}>
              {d.minecraftConfigured ? (
                <p>On. The server reads each player's stats file every hour. Players show up as keys waiting for a game; link each one to your Minecraft game.</p>
              ) : (
                <p>Mount the server's <code>world/stats</code> folder read-only into this app and set <code>MC_STATS_DIR</code> to where it lands, then restart. Each player becomes a key to link. The step-by-step is in docs/time-sources.md.</p>
              )}
              <p>Using Prism for the same game too? Only one of the two adds time, and you choose which when you link.</p>
            </SourceRow>
            <SourceRow id="ts-other" title="Anything else" status={sourceStatus("generic")}>
              <p>Send a total or a start and stop from any script. Every game also has a Start timer button.</p>
              <CodeCopy label="Example (lifetime total)" code={`curl -X POST "${url}/api/time/report" -H "Authorization: Bearer ${TOKEN}" -H "Content-Type: application/json" -d '{"source":"My launcher","key":"celeste","name":"Celeste","totalMin":120}'`} />
            </SourceRow>
          </div>
          <p className="ts-note">Steam play time is set up in the <SectionLink to="steam">Steam section</SectionLink> above.</p>

          <div className="st-folds">
            <Fold title="Your sources" status={d.sources.length === 0 ? "None yet" : d.sources.length === 1 ? "1 source" : `${d.sources.length} sources`}>
              {d.sources.length === 0 ? (
                <p className="muted">None yet. A source appears here the first time it reports, or after you set one up above and play something.</p>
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
            </Fold>
            <Fold title="Keys waiting for a game" status={unlinked.length ? `${unlinked.length} waiting` : "Nothing waiting"}>
              {unlinked.length === 0 ? (
                <p className="muted">Nothing waiting. A new instance, game or player shows up here after its first report.</p>
              ) : (
                <ul className="ts-list" aria-label="Keys waiting for a game">
                  {unlinked.map((l) => {
                    const chosen = pick[l.id] ?? sameTitle(l.displayName);
                    return (
                      <li key={l.id} className="ts-item ts-link">
                        <div className="ts-item-t">
                          <strong>{l.displayName}</strong>
                          <span className="muted">{l.sourceName}{l.pendingMin > 0 ? `. ${minText(l.pendingMin)} kept until you link it` : ""}</span>
                        </div>
                        <div className="ts-pick">
                          <GamePicker label={`Game for ${l.displayName}`} value={chosen} onChange={(id) => setPick((p) => ({ ...p, [l.id]: id }))} />
                        </div>
                        <button type="button" className="btn primary ts-sm" disabled={!chosen || busy} onClick={() => chosen && void startLink(l, chosen)}>
                          Link
                        </button>
                        <button type="button" className="btn ghost ts-sm" onClick={() => void link(l, { ignored: true })}>
                          Ignore key
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Fold>
            {linked.length ? (
              <Fold title="Linked keys" status={linked.length === 1 ? "1 key" : `${linked.length} keys`}>
                <ul className="ts-list" aria-label="Linked keys">
                  {linked.map((l) => (
                    <li key={l.id} className="ts-item">
                      <div className="ts-item-t">
                        <strong>{l.displayName}</strong>
                        <span className="muted">{l.sourceName}. {l.ignored ? "Ignored" : l.countsFrom ? `Linked to ${l.gameTitle ?? "a game"}. Not counted: time comes from ${l.countsFrom}` : `Adds to ${l.gameTitle ?? "a game"}`}</span>
                      </div>
                      {l.ignored ? (
                        <button type="button" className="btn ts-sm" onClick={() => void link(l, { ignored: false })}>Stop ignoring</button>
                      ) : (
                        <button type="button" className="btn ts-sm" onClick={() => void link(l, { gameId: null })}>Unlink</button>
                      )}
                    </li>
                  ))}
                </ul>
              </Fold>
            ) : null}
            {d.games.length ? (
              <Fold title="Time comes from" status={d.games.length === 1 ? "1 game" : `${d.games.length} games`}>
                <p className="ts-note">These games have more than one source. Only one adds time to each, so nothing is counted twice. Changing it affects new time only.</p>
                <ul className="ts-list" aria-label="Time comes from">
                  {d.games.map((g) => (
                    <li key={g.gameId} className="ts-item ts-choice">
                      <div className="ts-item-t">
                        <strong>{g.title}</strong>
                        <PrismVsServer options={g.options} />
                      </div>
                      <TimeFromSelect gameId={g.gameId} title={g.title} data={g} label={`Time comes from for ${g.title}`} />
                    </li>
                  ))}
                </ul>
              </Fold>
            ) : null}
          </div>

          <Dialog open={asking} onClose={() => setAsking(false)} title={`Which should count for ${ask?.title ?? "this game"}?`} width={480} onSubmit={() => void answer()}
            footer={
              <>
                <button type="button" className="btn ghost" onClick={() => setAsking(false)}>Cancel</button>
                <button type="submit" className="btn primary" disabled={busy}>Link</button>
              </>
            }
          >
            <p className="ts-note">This game already has another source of play time. Only one adds time, so nothing is counted twice. You can change it later under Time comes from.</p>
            {ask ? (
              <fieldset className="ts-ask">
                <legend className="sr-only">Source that counts</legend>
                {ask.options.map((o) => (
                  <label key={String(o.from)} className="ts-ask-o">
                    <input type="radio" name="ts-from" checked={ask.from === o.from} onChange={() => setAsk({ ...ask, from: o.from })} />
                    <span>
                      <b>{o.name}</b>
                      {prismAndServer(ask.options) && KIND_SEES[o.kind] ? <small>{KIND_SEES[o.kind]}</small> : null}
                    </span>
                  </label>
                ))}
              </fieldset>
            ) : null}
          </Dialog>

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

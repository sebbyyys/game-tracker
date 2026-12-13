import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { SteamReview, achCounts, initialReview, summaryText, toApplyBody, type ReviewState } from "../steam/SteamReview.tsx";
import { api, ApiError, type Mutation } from "../../lib/api.ts";
import { useSettings, useSteamConfigured } from "../../lib/queries.ts";
import { toast } from "../../lib/undo.ts";
import type { SteamApplyBody, SteamJob, SteamPreview } from "../../lib/types.ts";
import "../../styles/steam.css";
import { Section } from "./common.tsx";

interface Applied { added: number; linked: number; achievementsAdded: number; achievementsUpdated: number }
const EXPIRED = "That preview expired, run it again.";

/** Settings → Steam import: preview what would change, review it, then apply as one undoable change. */
export function SteamSection() {
  const qc = useQueryClient();
  const conf = useSteamConfigured();
  const settings = useSettings();
  const platforms = settings.data?.platforms ?? [];
  const [jobId, setJobId] = useState<string | null>(null);
  const [startErr, setStartErr] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [review, setReview] = useState<{ id: string; state: ReviewState } | null>(null);
  const [applying, setApplying] = useState(false);
  const [applyErr, setApplyErr] = useState<string | null>(null);
  const [done, setDone] = useState<Applied | null>(null);

  const job = useQuery({
    queryKey: ["steam-job", jobId],
    enabled: jobId !== null,
    retry: false,
    queryFn: () => api<SteamJob>(`/api/import/steam/preview/${jobId}`),
    refetchInterval: (q) => (q.state.data?.state === "running" || !q.state.data ? 1000 : false),
  });
  const j = job.data;
  const jobErr = job.error ? (job.error instanceof ApiError && job.error.status === 404 ? EXPIRED : job.error.message) : null;
  const preview: SteamPreview | null = j?.state === "done" ? j.result : null;
  const state = review && review.id === jobId ? review.state : null;
  const reset = () => { setJobId(null); setReview(null); setDone(null); setApplyErr(null); setStartErr(null); };

  const start = async () => {
    setStarting(true);
    reset();
    try {
      const r = await api<SteamJob>("/api/import/steam/preview", { method: "POST" });
      setJobId(r.id);
    } catch (e) {
      setStartErr((e as Error).message);
    } finally {
      setStarting(false);
    }
  };

  // Seed the review once the preview arrives.
  if (preview && jobId && (!review || review.id !== jobId)) setReview({ id: jobId, state: initialReview(preview, platforms) });

  const apply = async () => {
    if (!preview || !state || !jobId) return;
    setApplying(true);
    setApplyErr(null);
    try {
      const body: SteamApplyBody = toApplyBody(jobId, preview, state);
      const m = await api<Mutation<Applied>>("/api/import/steam/apply", { method: "POST", json: body });
      await qc.invalidateQueries({ queryKey: ["data"] });
      const r = m.result;
      setDone(r);
      setJobId(null);
      setReview(null);
      toast(`Imported from Steam: ${r.added} added, ${r.linked} linked, ${r.achievementsAdded + r.achievementsUpdated} achievements.`, { activityId: m.activityId });
    } catch (e) {
      setApplyErr(e instanceof ApiError && e.status === 404 ? EXPIRED : (e as Error).message);
    } finally {
      setApplying(false);
    }
  };

  const help = "Bring your Steam library in: add games to the backlog, link tracked games and sync unlocked achievements.";
  if (conf.isLoading) return <Section id="steam" title="Steam" help={help}><p className="muted">Loading…</p></Section>;
  if (!conf.data?.configured) {
    return (
      <Section id="steam" title="Steam" help={help}>
        <h3 className="st-sub">Set up Steam first</h3>
        <ol className="sv-steps">
          <li>Get a Steam Web API key at <a className="st-link" href="https://steamcommunity.com/dev/apikey" target="_blank" rel="noreferrer">steamcommunity.com/dev/apikey</a>.</li>
          <li>Add <code>STEAM_API_KEY</code> (the key) and <code>STEAM_ID</code> (your SteamID64, custom profile name or profile link) to the server's .env file, then restart the server.</li>
          <li>On Steam, set your profile's "Game details" privacy to Public so the list can be read.</li>
        </ol>
        <p className="muted">The key stays in the server's .env and is never entered here.</p>
      </Section>
    );
  }

  const running = starting || (jobId !== null && !j && !jobErr) || j?.state === "running";
  const pct = j && j.progress.total > 0 ? Math.min(100, Math.round((j.progress.done / j.progress.total) * 100)) : 0;
  const error = startErr ?? jobErr ?? (j?.state === "failed" ? (j.error ?? "Steam import failed. Try again.") : null);
  const a = preview && state ? achCounts(preview, state) : null;
  const nothing = !preview || !state || (state.add.size === 0 && state.link.size === 0 && (a?.total ?? 0) === 0);

  return (
    <Section id="steam" title="Steam" help={help}>
      <p className="sv-safe">Checking only reads your Steam library. Nothing in your tracker changes until you select Apply.</p>
      <div className="st-save" style={{ justifyContent: "flex-start" }}>
        <button type="button" className="btn primary" disabled={running || applying} onClick={() => void start()}>{preview ? "Check again" : "Check my Steam library"}</button>
      </div>
      {error ? <p className="st-err" role="alert" style={{ marginTop: 10 }}>{error}</p> : null}
      {running ? (
        <div className="sv-prog" role="status">
          <p>{j?.progress.step || "Starting…"}{j && j.progress.total > 0 ? ` (${j.progress.done} of ${j.progress.total})` : ""}</p>
          <div className="sv-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Steam check progress"><span style={{ width: `${pct}%` }} /></div>
        </div>
      ) : null}
      {done ? (
        <div className="sv-done" role="status">
          <h3 className="st-sub">Imported from Steam</h3>
          <p>Added {done.added} {done.added === 1 ? "game" : "games"}, linked {done.linked}, marked {done.achievementsUpdated} achievements as unlocked and added {done.achievementsAdded}. You can undo this from the toast or the activity log.</p>
        </div>
      ) : null}
      {preview && state ? (
        <>
          <p className="muted">You own {preview.owned} games on Steam. Review what would change.</p>
          <SteamReview p={preview} s={state} platforms={platforms} set={(next) => setReview({ id: jobId!, state: next })} />
          <div className="sv-apply">
            <span className="sv-sum" aria-live="polite">{summaryText(preview, state)}</span>
            {applyErr ? <span className="st-err" role="alert">{applyErr}</span> : null}
            <button type="button" className="btn primary" disabled={applying || nothing} onClick={() => void apply()}>{applying ? "Applying…" : "Apply"}</button>
          </div>
        </>
      ) : null}
    </Section>
  );
}

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../lib/api.ts";
import { keys, useEnrich } from "../../lib/queries.ts";
import { toast } from "../../lib/undo.ts";
import { Section } from "./common.tsx";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Steam art and Backloggd links: what the background lookup has done, and a way to retry the misses. */
export function ArtSection() {
  const qc = useQueryClient();
  const q = useEnrich();
  const [busy, setBusy] = useState(false);
  const s = q.data;
  const retry = async () => {
    setBusy(true);
    try {
      const r = await api<{ queued: number }>("/api/enrich/missing", { method: "POST" });
      toast(`Queued ${plural(r.queued, "game", "games")}.`);
      await qc.invalidateQueries({ queryKey: keys.enrich });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusy(false);
    }
  };
  const help = "The server looks up each new game by title: art from Steam, and its page on Backloggd. Your browser only talks to this app.";
  return (
    <Section id="art" title="Art and links" help={help}>
      {q.isError ? (
        <p className="st-err" role="alert">
          {(q.error as Error).message}
        </p>
      ) : !s ? (
        <p className="muted">Loading…</p>
      ) : !s.enabled ? (
        <p>Art and link lookup is off. Set <code>ENRICH=on</code> in the server's .env to fetch Steam art and Backloggd links.</p>
      ) : (
        <>
          {s.paused ? (
            <p className="st-err" role="status">
              Paused: {s.lastError ?? "the last lookup failed"}
            </p>
          ) : null}
          <div className="st-plan st-art" role="group" aria-label="Art lookup results">
            <div>
              <b>{s.found}</b>
              <span>With art</span>
            </div>
            <div>
              <b>{s.queued}</b>
              <span>Queued{s.current ? `, now ${s.current}` : ""}</span>
            </div>
            <div>
              <b>{s.skipped}</b>
              <span>Not on Steam</span>
            </div>
            <div>
              <b>{s.notFound}</b>
              <span>No match</span>
            </div>
            <div>
              <b>{s.error}</b>
              <span>Failed</span>
            </div>
          </div>
          <dl className="st-dl st-art-dl">
            <dt>HowLongToBeat</dt>
            <dd>{s.missingHltb === 0 ? "Every game has a link." : `${plural(s.missingHltb, "game has", "games have")} no HowLongToBeat link. Hermes fills these from the Lookup queue.`}</dd>
            <dt>Backloggd</dt>
            <dd>{s.missingBackloggd === 0 ? "Every game has a link." : `${plural(s.missingBackloggd, "game has", "games have")} no Backloggd link. Add it in the game's Details tab.`}</dd>
          </dl>
          <div className="st-save" style={{ justifyContent: "flex-start" }}>
            <button type="button" className="btn" disabled={busy || s.paused || s.notFound + s.error === 0} onClick={() => void retry()}>
              Look up missing art
            </button>
            {s.notFound + s.error === 0 ? <span className="muted">Nothing to retry.</span> : null}
          </div>
        </>
      )}
    </Section>
  );
}

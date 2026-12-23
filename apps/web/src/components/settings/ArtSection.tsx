import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../lib/api.ts";
import { keys, useEnrich } from "../../lib/queries.ts";
import { toast } from "../../lib/undo.ts";
import { Section, SectionLink, SRow } from "./common.tsx";
import { Fold } from "./Fold.tsx";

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
        <p>Art and link lookup is off. See <SectionLink to="sources">Integrations</SectionLink> to turn lookups on.</p>
      ) : (
        <>
          {s.paused ? (
            <p className="st-err" role="status">
              Paused: {s.lastError ?? "the last lookup failed"}
            </p>
          ) : null}
          <dl className="st-stats" aria-label="Art lookup results">
            <div><dt>With art</dt><dd>{s.found}</dd></div>
            <div><dt>{s.current ? `Queued, now ${s.current}` : "Queued"}</dt><dd>{s.queued}</dd></div>
            <div><dt>Not on Steam</dt><dd>{s.skipped}</dd></div>
            <div><dt>No match</dt><dd>{s.notFound}</dd></div>
            <div><dt>Failed</dt><dd>{s.error}</dd></div>
          </dl>
          <Fold title="Missing links" status={s.missingHltb + s.missingBackloggd === 0 ? "Complete" : `${s.missingHltb + s.missingBackloggd} missing`}>
            <SRow title="HowLongToBeat" help={s.missingHltb === 0 ? "Every game has a link." : `${plural(s.missingHltb, "game has", "games have")} no HowLongToBeat link. Hermes fills these from the Lookup queue.`}>
              <span className="muted">{s.missingHltb === 0 ? "Complete" : `${s.missingHltb} missing`}</span>
            </SRow>
            <SRow title="Backloggd" help={s.missingBackloggd === 0 ? "Every game has a link." : `${plural(s.missingBackloggd, "game has", "games have")} no Backloggd link. Add it in the game's Details tab.`}>
              <span className="muted">{s.missingBackloggd === 0 ? "Complete" : `${s.missingBackloggd} missing`}</span>
            </SRow>
          </Fold>
          <SRow title="Look up missing art" help={s.notFound + s.error === 0 ? "Nothing to retry." : "Try again for games with no match or a failed lookup."}>
            <button type="button" className="btn" disabled={busy || s.paused || s.notFound + s.error === 0} onClick={() => void retry()}>
              Look up missing art
            </button>
          </SRow>
        </>
      )}
    </Section>
  );
}

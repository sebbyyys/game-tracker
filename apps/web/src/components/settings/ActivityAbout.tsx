import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight, ExternalLink, LogOut } from "lucide-react";
import { useState } from "react";
import { Icon } from "../ui.tsx";
import { api, BASE } from "../../lib/api.ts";
import { keys, undoActivity, useActivity, useAuthStatus } from "../../lib/queries.ts";
import { toast } from "../../lib/undo.ts";
import type { ActivityItem } from "../../lib/types.ts";
import { Section } from "./common.tsx";

const SOURCE: Record<string, string> = { ui: "You", api: "API", cli: "Import" };
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function ActivitySection() {
  const qc = useQueryClient();
  const first = useActivity();
  const [busyId, setBusyId] = useState<number | null>(null);
  const items = (first.data?.items ?? []).slice(0, 10);

  const undo = async (it: ActivityItem) => {
    setBusyId(it.id);
    try {
      await undoActivity(it.id);
      await qc.invalidateQueries({ queryKey: ["data"] });
      toast("Undone.");
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Section id="activity" title="Activity log" help="Your latest changes from you, the API and imports. Most can be undone.">
      {first.isLoading ? <p className="muted">Loading…</p> : items.length === 0 ? <p className="muted">No activity yet. Changes you make show up here.</p> : (
        <table className="ct st-act">
          <thead><tr><th>When</th><th>What happened</th><th>By</th><th /></tr></thead>
          <tbody>
            {items.map((it) => (
              <tr key={it.id} className={it.undoneAt ? "st-undone" : undefined}>
                <td className="num muted">{when(it.at)}</td>
                <td title={it.summary}>{it.summary}</td>
                <td className="muted">{SOURCE[it.source] ?? it.source}</td>
                <td className="n">
                  {it.undoneAt ? <span className="muted">Undone</span> : it.undoable ? <button type="button" className="btn" disabled={busyId === it.id} onClick={() => void undo(it)}>Undo</button> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="st-save" style={{ justifyContent: "flex-start" }}>
        <Link to="/activity" className="st-link">Open the full activity log <Icon icon={ArrowRight} /></Link>
      </div>
    </Section>
  );
}

export function AboutSection() {
  const qc = useQueryClient();
  const auth = useAuthStatus();
  const logout = async () => {
    try {
      await api("/api/auth/logout", { method: "POST" });
    } finally {
      await qc.invalidateQueries({ queryKey: keys.auth });
    }
  };
  return (
    <Section id="api" title="API and about">
      <dl className="st-dl">
        <dt>Version</dt>
        <dd>{auth.data?.version ?? "…"}</dd>
        <dt>Sign-in</dt>
        <dd>{auth.data ? (auth.data.authMode === "password" ? "Password" : "None (open on your network)") : "…"}</dd>
        <dt>API docs</dt>
        <dd>
          <a href={`${BASE}/api/docs`} target="_blank" rel="noreferrer" className="st-link">
            Open the API reference <Icon icon={ExternalLink} />
          </a>
        </dd>
        <dt>Hermes</dt>
        <dd>
          Set <code>API_TOKEN</code> in the server's .env, then send <code>Authorization: Bearer &lt;token&gt;</code> with each request.
        </dd>
      </dl>
      {auth.data?.authMode === "password" ? (
        <div className="st-save" style={{ justifyContent: "flex-start" }}>
          <button type="button" className="btn" onClick={() => void logout()}>
            <Icon icon={LogOut} />Sign out
          </button>
        </div>
      ) : null}
    </Section>
  );
}

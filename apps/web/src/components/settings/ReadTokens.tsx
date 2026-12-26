import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { api } from "../../lib/api.ts";
import { toast } from "../../lib/undo.ts";
import { NewTokenDialog, TOKENS_KEY } from "../tokens/NewTokenDialog.tsx";
import { SRow } from "./common.tsx";
import "../../styles/profile.css";

interface ReadToken {
  id: number;
  name: string;
  hint: string;
  createdAt: string;
  lastUsedAt: string | null;
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

function lastUsed(iso: string | null): string {
  if (!iso) return "Never used";
  const then = new Date(iso).toDateString();
  const now = new Date();
  if (then === now.toDateString()) return "Last used today";
  if (then === new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString()) return "Last used yesterday";
  return `Last used ${day(iso)}`;
}

/** Settings → API and about: read-only tokens for dashboards and scripts. */
export function ReadTokens() {
  // The demo runs in your browser: there is no server for a dashboard to ask.
  const demo = document.documentElement.hasAttribute("data-demo");
  const [dialog, setDialog] = useState({ open: false, run: 0 });
  const make = useRef<HTMLButtonElement>(null);
  return (
    <>
      <SRow title="Read-only tokens" help="For a dashboard or script that shows your games. A token can read your games, notes, prices, stats and who you played with, but can't change anything.">
        {demo ? null : (
          <button type="button" className="btn" ref={make} onClick={() => setDialog((d) => ({ open: true, run: d.run + 1 }))}>
            Make a token
          </button>
        )}
      </SRow>
      {demo ? (
        <p className="muted">Not available in the demo. A token needs your own server.</p>
      ) : (
        <>
          <TokenList onRemoved={() => make.current?.focus()} />
          <NewTokenDialog {...dialog} onClose={() => setDialog((d) => ({ ...d, open: false }))} />
        </>
      )}
    </>
  );
}

function TokenList({ onRemoved }: { onRemoved: () => void }) {
  const q = useQuery({ queryKey: TOKENS_KEY, queryFn: () => api<{ tokens: ReadToken[] }>("/api/tokens") });
  if (q.isError && !q.data)
    return (
      <p className="st-err" role="alert">
        Couldn't load tokens. {q.error.message}
      </p>
    );
  if (!q.data?.tokens.length) return null;
  return (
    <ul className="pf-sessions st-tokens" aria-label="Read-only tokens">
      {q.data.tokens.map((t) => (
        <TokenRow key={t.id} token={t} onRemoved={onRemoved} />
      ))}
    </ul>
  );
}

function TokenRow({ token, onRemoved }: { token: ReadToken; onRemoved: () => void }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<"view" | "ask" | "kept">("view");
  const [busy, setBusy] = useState(false);

  const remove = async () => {
    setBusy(true);
    try {
      await api(`/api/tokens/${token.id}`, { method: "DELETE" });
      toast(`Removed the token ${token.name}.`);
      onRemoved();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
      setBusy(false);
    }
    void qc.invalidateQueries({ queryKey: TOKENS_KEY });
    void qc.invalidateQueries({ queryKey: ["data"] });
  };

  if (mode === "ask") {
    return (
      <li role="group" aria-label={`Remove ${token.name}`}>
        <span className="st-tok">Remove {token.name}? Whatever uses it stops working.</span>
        <span className="st-tok-acts">
          <button type="button" className="btn danger" disabled={busy} onClick={() => void remove()}>
            Remove token
          </button>
          <button type="button" className="btn" autoFocus onClick={() => setMode("kept")}>
            Keep it
          </button>
        </span>
      </li>
    );
  }
  return (
    <li>
      <span className="st-tok">
        <b>{token.name}</b>
        <span className="muted">
          ends in {token.hint} · Made {day(token.createdAt)} · {lastUsed(token.lastUsedAt)}
        </span>
      </span>
      <button type="button" className="btn" autoFocus={mode === "kept"} aria-label={`Remove ${token.name}`} onClick={() => setMode("ask")}>
        Remove
      </button>
    </li>
  );
}

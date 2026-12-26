import { useQueryClient } from "@tanstack/react-query";
import { cleanTag, tagKey } from "@gt/core";
import { useId, useState, type ReactNode } from "react";
import { api, type Mutation } from "../../lib/api.ts";
import { toast } from "../../lib/undo.ts";
import { plural, q } from "../tags/helpers.ts";
import "../../styles/tags.css";

export type Named = { name: string; games: number } | { name: string; count: number };

/** What the row is about, for its wording and its requests. */
export interface NameKind {
  /** "tag" in "Rename tag co-op"; empty when the name alone says enough. */
  noun: string;
  /** The routes' prefix: `/rename` and `/remove` follow. */
  api: string;
  maxLength: number;
  removeLabel: string;
}

const countOf = (n: Named) => ("count" in n ? n.count : n.games);

/**
 * One name in Settings (a tag, or someone you play with): how many games have it, rename (or merge into another one) and
 * remove, each one activity entry with Undo.
 */
export function NameRow({ tag, all, kind, link }: { tag: Named; all: Named[]; kind: NameKind; link: ReactNode }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<"view" | "rename" | "remove">("view");
  const [name, setName] = useState(tag.name);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const next = cleanTag(name);
  const the = kind.noun ? `${kind.noun} ` : "";
  const target = next ? all.find((t) => tagKey(t.name) === tagKey(next) && tagKey(t.name) !== tagKey(tag.name)) : undefined;
  const unchanged = !next || next === tag.name;
  const mergeId = useId();

  const call = async (path: string, body: object, message: (games: number) => string) => {
    setBusy(true);
    setErr(null);
    try {
      const m = await api<Mutation<{ games: number }>>(path, { method: "POST", json: body });
      await qc.invalidateQueries({ queryKey: ["data"] });
      toast(message(m.result.games), { activityId: m.activityId });
      setMode("view");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const rename = () => {
    if (unchanged || !next) return;
    void call(`${kind.api}/rename`, { from: tag.name, to: next }, (n) =>
      target ? `Merged ${the}${q(tag.name)} into ${q(target.name)} (${plural(n, "game", "games")}).` : `Renamed ${the}${q(tag.name)} to ${q(next)} (${plural(n, "game", "games")}).`,
    );
  };

  return (
    <li className="tg-row">
      <div className="tg-grow">
        <span className="tg">
          <span>{tag.name}</span>
        </span>
        <span className="tg-n">{plural(countOf(tag), "game", "games")}</span>
      </div>
      {mode === "view" ? (
        <div className="tg-acts">
          {link}
          <button
            type="button"
            className="btn"
            aria-label={`Rename ${the}${tag.name}`}
            onClick={() => {
              setName(tag.name);
              setErr(null);
              setMode("rename");
            }}
          >
            Rename
          </button>
          <button
            type="button"
            className="btn"
            aria-label={`Remove ${the}${tag.name}`}
            onClick={() => {
              setErr(null);
              setMode("remove");
            }}
          >
            Remove
          </button>
        </div>
      ) : null}
      {mode === "rename" ? (
        <div className="tg-edit-row">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              rename();
            }}
            onKeyDown={(e) => e.key === "Escape" && setMode("view")}
          >
            <input className="inp" autoFocus value={name} maxLength={kind.maxLength} aria-label={`New name for ${the}${tag.name}`} aria-describedby={mergeId} autoComplete="off" onChange={(e) => setName(e.target.value)} />
            <button className="btn primary" disabled={busy || unchanged}>
              {target ? "Merge" : "Save name"}
            </button>
            <button type="button" className="btn ghost" onClick={() => setMode("view")}>
              Cancel
            </button>
          </form>
          <p id={mergeId} className="tg-merge" aria-live="polite">
            {target ? `Merges into ${q(target.name)} (${plural(countOf(target), "game", "games")}).` : ""}
          </p>
          {err ? (
            <p className="tg-err" role="alert">
              {err}
            </p>
          ) : null}
        </div>
      ) : null}
      {mode === "remove" ? (
        <div className="tg-confirm" role="group" aria-label={`Remove ${the}${tag.name}`}>
          <span>
            Remove {q(tag.name)} from {plural(countOf(tag), "game", "games")}?
          </span>
          <button type="button" className="btn primary" autoFocus disabled={busy} onClick={() => void call(`${kind.api}/remove`, { name: tag.name }, (n) => `Removed ${the}${q(tag.name)} from ${plural(n, "game", "games")}.`)}>
            {kind.removeLabel}
          </button>
          <button type="button" className="btn ghost" onClick={() => setMode("view")}>
            Keep it
          </button>
          {err ? (
            <p className="tg-err" role="alert">
              {err}
            </p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

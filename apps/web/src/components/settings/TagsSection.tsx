import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { MAX_TAG_LENGTH, cleanTag, tagKey } from "@gt/core";
import { useState } from "react";
import { api, type Mutation } from "../../lib/api.ts";
import { useTags } from "../../lib/queries.ts";
import { toast } from "../../lib/undo.ts";
import { plural, q } from "../tags/helpers.ts";
import { Section } from "./common.tsx";
import "../../styles/tags.css";

type Tag = { name: string; count: number };

/** Settings → Tags: every tag with its game count; rename (or merge into another tag) and remove. */
export function TagsSection() {
  const tags = useTags();
  const list = tags.data ?? [];
  return (
    <Section id="tags" title="Tags" help="Labels you put on games, like co-op or comfort. Renaming a tag to the name of another one merges them." fold={{ status: !tags.data ? undefined : list.length === 0 ? "No tags" : list.length === 1 ? "1 tag" : `${list.length} tags` }}>
      {tags.isError ? (
        <p className="tg-err" role="alert">
          Couldn't load tags. {(tags.error as Error).message}
        </p>
      ) : tags.isLoading ? (
        <p className="muted">Loading tags…</p>
      ) : list.length === 0 ? (
        <p className="muted">No tags yet. Add one in a game's Details tab, or select games in the Backlog and use Add tag.</p>
      ) : (
        <ul className="tg-rows">
          {list.map((t) => (
            <TagRow key={tagKey(t.name)} tag={t} all={list} />
          ))}
        </ul>
      )}
    </Section>
  );
}

function TagRow({ tag, all }: { tag: Tag; all: Tag[] }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<"view" | "rename" | "remove">("view");
  const [name, setName] = useState(tag.name);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const next = cleanTag(name);
  const target = next ? all.find((t) => tagKey(t.name) === tagKey(next) && tagKey(t.name) !== tagKey(tag.name)) : undefined;
  const unchanged = !next || next === tag.name;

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
    void call("/api/tags/rename", { from: tag.name, to: next }, (n) =>
      target ? `Merged tag ${q(tag.name)} into ${q(target.name)} (${plural(n, "game", "games")}).` : `Renamed tag ${q(tag.name)} to ${q(next)} (${plural(n, "game", "games")}).`,
    );
  };

  return (
    <li className="tg-row">
      <div className="tg-grow">
        <span className="tg">
          <span>{tag.name}</span>
        </span>
        <span className="tg-n">{plural(tag.count, "game", "games")}</span>
      </div>
      {mode === "view" ? (
        <div className="tg-acts">
          <Link to="/backlog" search={{ tag: tag.name } as never} className="tg-link">
            Show in backlog
          </Link>
          <button
            type="button"
            className="btn"
            aria-label={`Rename tag ${tag.name}`}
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
            aria-label={`Remove tag ${tag.name}`}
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
            <input className="inp" autoFocus value={name} maxLength={MAX_TAG_LENGTH} aria-label={`New name for tag ${tag.name}`} aria-describedby={`tg-m-${tagKey(tag.name)}`} autoComplete="off" onChange={(e) => setName(e.target.value)} />
            <button className="btn primary" disabled={busy || unchanged}>
              {target ? "Merge" : "Save name"}
            </button>
            <button type="button" className="btn ghost" onClick={() => setMode("view")}>
              Cancel
            </button>
          </form>
          <p id={`tg-m-${tagKey(tag.name)}`} className="tg-merge" aria-live="polite">
            {target ? `Merges into ${q(target.name)} (${plural(target.count, "game", "games")}).` : ""}
          </p>
          {err ? (
            <p className="tg-err" role="alert">
              {err}
            </p>
          ) : null}
        </div>
      ) : null}
      {mode === "remove" ? (
        <div className="tg-confirm" role="group" aria-label={`Remove tag ${tag.name}`}>
          <span>
            Remove {q(tag.name)} from {plural(tag.count, "game", "games")}?
          </span>
          <button type="button" className="btn primary" autoFocus disabled={busy} onClick={() => void call("/api/tags/remove", { name: tag.name }, (n) => `Removed tag ${q(tag.name)} from ${plural(n, "game", "games")}.`)}>
            Remove tag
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

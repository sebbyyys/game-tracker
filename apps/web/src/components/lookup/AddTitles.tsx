import { useState } from "react";
import { api, type Mutation } from "../../lib/api.ts";
import { useRunAction } from "../../lib/actions.ts";
import type { LookupItem } from "../../lib/types.ts";
import { Panel } from "../ui.tsx";

export function AddTitles() {
  const { run, busy } = useRunAction();
  const [text, setText] = useState("");
  const names = text.split("\n").map((s) => s.trim()).filter(Boolean);
  const submit = async () => {
    if (names.length === 0) return;
    const res = await run(
      () => api<Mutation<LookupItem[]>>("/api/lookup", { method: "POST", json: { items: names.map((name) => ({ name })) } }),
      (r) => `Added ${r.length} ${r.length === 1 ? "title" : "titles"} to the lookup list.`,
    );
    if (res) setText("");
  };
  return (
    <Panel title="Add titles" hue="lookup">
      <form
        className="lk-add"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label htmlFor="lk-titles" className="sr-only">
          Titles, one per line
        </label>
        <textarea
          id="lk-titles"
          className="txa"
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={"One title per line\nHollow Knight\nDisco Elysium"}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              void submit();
            }
          }}
        />
        <div className="lk-add-foot">
          <span className="muted">{names.length > 0 ? `${names.length} ${names.length === 1 ? "title" : "titles"} ready` : "Ctrl+Enter adds them."}</span>
          <button type="submit" className="btn primary" disabled={busy || names.length === 0}>
            Add {names.length > 1 ? `${names.length} titles` : "title"}
          </button>
        </div>
      </form>
    </Panel>
  );
}

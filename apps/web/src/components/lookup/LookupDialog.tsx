import { useEffect, useState } from "react";
import { LOOKUP_STATUSES } from "@gt/core";
import { Dialog } from "../Dialog.tsx";
import { DurationField } from "../DurationField.tsx";
import { api, type Mutation } from "../../lib/api.ts";
import { useRunAction } from "../../lib/actions.ts";
import { useDurationField } from "../../lib/duration-field.ts";
import type { LookupItem } from "../../lib/types.ts";

/** "fill" records the HowLongToBeat times (Hermes does this through the API; this is the manual way). "edit" changes any field. */
export function LookupDialog({ item, mode, onClose }: { item: LookupItem | null; mode: "fill" | "edit"; onClose: () => void }) {
  const { run, busy } = useRunAction();
  const main = useDurationField();
  const extra = useDurationField();
  const full = useDurationField();
  const [name, setName] = useState("");
  const [matchedAs, setMatchedAs] = useState("");
  const [matchPct, setMatchPct] = useState("");
  const [notes, setNotes] = useState("");
  const [status, setStatus] = useState("Pending");
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!item) return;
    main.reset(item.hltbMainMin);
    extra.reset(item.hltbExtraMin);
    full.reset(item.hltb100Min);
    setName(item.name);
    setMatchedAs(item.matchedAs ?? "");
    setMatchPct(item.matchPct == null ? "" : String(item.matchPct));
    setNotes(item.notes ?? "");
    setStatus(item.status);
    setErr(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item]);

  if (!item && mode === "fill") return <Dialog open={false} onClose={onClose} title="" children={null} />;

  const submit = async () => {
    if (!item) return;
    if (main.minutes === undefined || extra.minutes === undefined || full.minutes === undefined) return setErr("Check the times: use a form like 23h 50m, 23:50 or 23.5.");
    const pct = matchPct.trim() === "" ? null : Number(matchPct);
    if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) return setErr("Match is a percentage between 0 and 100.");
    const times = { main: main.minutes, extra: extra.minutes, completionist: full.minutes };
    const ok =
      mode === "fill"
        ? await run(() => api<Mutation<LookupItem>>(`/api/lookup/${item.id}/fill`, { method: "POST", json: { ...times, matchedAs: matchedAs.trim() || null, matchPct: pct } }), `Filled in ${item.name}.`)
        : await run(
            () =>
              api<Mutation<LookupItem>>(`/api/lookup/${item.id}`, {
                method: "PATCH",
                json: { name: name.trim() || item.name, status, hltbMainMin: times.main, hltbExtraMin: times.extra, hltb100Min: times.completionist, matchedAs: matchedAs.trim() || null, matchPct: pct, notes: notes.trim() || null },
              }),
            `Saved ${name.trim() || item.name}.`,
          );
    if (ok) onClose();
  };

  const notFound = async () => {
    if (!item) return;
    const ok = await run(() => api<Mutation<LookupItem>>(`/api/lookup/${item.id}/fill`, { method: "POST", json: { status: "Not Found" } }), `Marked ${item.name} as not found.`);
    if (ok) onClose();
  };

  return (
    <Dialog
      open={item !== null}
      onClose={onClose}
      title={mode === "fill" ? "Fill in times" : "Edit lookup item"}
      sub={mode === "fill" ? item?.name : undefined}
      onSubmit={() => void submit()}
      footer={
        <>
          {mode === "fill" ? (
            <button type="button" className="btn left" onClick={() => void notFound()} disabled={busy}>
              Not found
            </button>
          ) : null}
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            Save
          </button>
        </>
      }
    >
      <div className="form-grid">
        {mode === "edit" ? (
          <>
            <div className="field span2">
              <label htmlFor="lk-name">Name</label>
              <input id="lk-name" className="inp" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="field span2">
              <label htmlFor="lk-status">Status</label>
              <select id="lk-status" className="sel" value={status} onChange={(e) => setStatus(e.target.value)}>
                {LOOKUP_STATUSES.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </div>
          </>
        ) : null}
        <DurationField label="Main story" field={main} autoFocus={mode === "fill"} />
        <DurationField label="Main + extras" field={extra} />
        <DurationField label="Completionist (100%)" field={full} />
        <div className="field">
          <label htmlFor="lk-pct">Match (%)</label>
          <input id="lk-pct" className="inp num" inputMode="decimal" value={matchPct} onChange={(e) => setMatchPct(e.target.value)} placeholder="e.g. 96" />
          <span className="hint" />
        </div>
        <div className="field span2">
          <label htmlFor="lk-as">Matched as</label>
          <input id="lk-as" className="inp" value={matchedAs} onChange={(e) => setMatchedAs(e.target.value)} placeholder="The HowLongToBeat title" />
          <span className="hint">Becomes the game's title when you add it to the backlog.</span>
        </div>
        {mode === "edit" ? (
          <div className="field span2">
            <label htmlFor="lk-notes">Notes</label>
            <textarea id="lk-notes" className="txa" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        ) : null}
      </div>
      {err ? (
        <p role="alert" style={{ color: "var(--err)", fontSize: 13 }}>
          {err}
        </p>
      ) : null}
    </Dialog>
  );
}

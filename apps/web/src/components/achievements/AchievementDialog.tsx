import { useEffect, useState } from "react";
import { ACHIEVEMENT_STATUSES, ACHIEVEMENT_TYPES } from "@gt/core";
import { Dialog } from "../Dialog.tsx";
import { api, type Mutation } from "../../lib/api.ts";
import { useRunAction } from "../../lib/actions.ts";
import { useGameIndex } from "../../lib/queries.ts";
import { playCue } from "../../lib/sound/cue.ts";
import type { Achievement } from "../../lib/types.ts";
import { GamePicker } from "./GamePicker.tsx";
import { Select, strOptions } from "../Select.tsx";

export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Add (no `item`) or edit an achievement. */
export function AchievementDialog({ open, onClose, item, defaultGameId }: { open: boolean; onClose: () => void; item?: Achievement | null; defaultGameId?: number | null }) {
  const { run, busy } = useRunAction();
  const games = useGameIndex();
  const [gameId, setGameId] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [type, setType] = useState<string>("Base");
  const [status, setStatus] = useState<string>("Locked");
  const [date, setDate] = useState("");
  const [rarity, setRarity] = useState("");
  const [notes, setNotes] = useState("");
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setGameId(item?.gameId ?? defaultGameId ?? null);
    setName(item?.name ?? "");
    setDescription(item?.description ?? "");
    setType(item?.type ?? "Base");
    setStatus(item?.status ?? "Locked");
    setDate(item?.unlockedOn ?? "");
    setRarity(item?.rarityPct == null ? "" : String(item.rarityPct));
    setNotes(item?.notes ?? "");
    setErr(null);
  }, [open, item, defaultGameId]);

  const submit = async () => {
    if (gameId == null) return setErr("Pick the game this achievement belongs to.");
    if (!name.trim()) return setErr("Give the achievement a name.");
    const r = rarity.trim() === "" ? null : Number(rarity);
    if (r !== null && (!Number.isFinite(r) || r < 0 || r > 100)) return setErr("Rarity is a percentage between 0 and 100.");
    const unlockedOn = status === "Unlocked" ? date || today() : null;
    const body = { name: name.trim(), description: description.trim() || null, type, status, unlockedOn, rarityPct: r, notes: notes.trim() || null };
    const res = await run(
      () =>
        item
          ? api<Mutation<Achievement>>(`/api/achievements/${item.id}`, { method: "PATCH", json: body })
          : api<Mutation<Achievement>>("/api/achievements", { method: "POST", json: { gameId, ...body } }),
      item ? `Saved ${name.trim()}.` : `Added ${name.trim()}.`,
    );
    // Only a locked one marked unlocked makes a sound; adding one that is already unlocked is just record keeping.
    if (res && item && item.status !== "Unlocked" && status === "Unlocked") playCue({ unlocked: [res.rarityPct] });
    if (res) onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={item ? "Edit achievement" : "Add achievement"}
      onSubmit={() => void submit()}
      footer={
        <>
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            {item ? "Save" : "Add achievement"}
          </button>
        </>
      }
    >
      <div className="form-grid">
        <div className="span2">
          {item ? (
            <div className="field">
              <span className="lbl">Game</span>
              <div className="sub2">{games.data?.find((g) => g.id === item.gameId)?.title ?? "…"}</div>
            </div>
          ) : (
            <GamePicker value={gameId} onChange={setGameId} autoFocus />
          )}
        </div>
        <div className="field span2">
          <label htmlFor="ach-name">Name</label>
          <input id="ach-name" className="inp" value={name} onChange={(e) => setName(e.target.value)} autoFocus={!!item} />
        </div>
        <div className="field span2">
          <label htmlFor="ach-desc">Description</label>
          <input id="ach-desc" className="inp" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="ach-type">Type</label>
          <Select id="ach-type" value={type} onChange={setType} options={strOptions(ACHIEVEMENT_TYPES)} />
        </div>
        <div className="field">
          <label htmlFor="ach-status">Status</label>
          <Select id="ach-status" value={status} onChange={setStatus} options={strOptions(ACHIEVEMENT_STATUSES)} />
        </div>
        <div className="field">
          <label htmlFor="ach-date">Unlocked on</label>
          <input id="ach-date" type="date" className="inp" max={item?.unlockedOn && item.unlockedOn > today() ? item.unlockedOn : today()} value={date} disabled={status !== "Unlocked"} onChange={(e) => setDate(e.target.value)} />
          <span className="hint">{status === "Unlocked" && !date ? "Defaults to today." : ""}</span>
        </div>
        <div className="field">
          <label htmlFor="ach-rar">Rarity (% of players)</label>
          <input id="ach-rar" className="inp num" inputMode="decimal" value={rarity} onChange={(e) => setRarity(e.target.value)} placeholder="e.g. 3.2" />
          <span className="hint">Under 5% counts as rare.</span>
        </div>
        <div className="field span2">
          <label htmlFor="ach-notes">Notes</label>
          <textarea id="ach-notes" className="txa" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </div>
      {err ? (
        <p className="hint bad" role="alert" style={{ color: "var(--err)", fontSize: 13 }}>
          {err}
        </p>
      ) : null}
    </Dialog>
  );
}

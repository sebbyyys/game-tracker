import { useEffect, useState } from "react";
import type { ArtSlot } from "@gt/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api.ts";
import { invalidateData } from "../../lib/optimistic.ts";
import { toast } from "../../lib/undo.ts";
import type { Game } from "../../lib/types.ts";
import { Dialog } from "../Dialog.tsx";

export interface ArtReport {
  report: { steam: string; steamgriddb: string; igdb: string; wikipedia: string; checkedAt: string } | null;
  custom: boolean;
}

/** What each art source said at the last lookup (server keeps it per game). */
export function useArtReport(g: Pick<Game, "id" | "artVersion" | "artStatus">) {
  return useQuery({ queryKey: ["data", "art-report", g.id, g.artVersion, g.artStatus], queryFn: () => api<ArtReport>(`/api/games/${g.id}/art/report`) });
}

const NAMES = { steam: "Steam", steamgriddb: "SteamGridDB", igdb: "IGDB", wikipedia: "Wikipedia" } as const;

/** "Steam: not on Steam, Wikipedia: no picture, IGDB: no key" as a list of [source, answer]. */
export function reportItems(r: NonNullable<ArtReport["report"]>): [string, string][] {
  return (Object.keys(NAMES) as (keyof typeof NAMES)[]).filter((k) => r[k] !== "not checked").map((k) => [NAMES[k], r[k]]);
}

const MAX = 8 * 1024 * 1024;

/** Set your own cover (tall) or banner (wide): paste an image link or choose a file, check the preview, save. */
export function CoverDialog({ game, slot, open, onClose }: { game: Game; slot: ArtSlot; open: boolean; onClose: () => void }) {
  const noun = slot === "cover" ? "cover" : "banner";
  const qc = useQueryClient();
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (open) return;
    setUrl("");
    setFile(null);
    setErr(null);
  }, [open]);
  // Preview a chosen file locally (a blob URL never leaves the browser). A pasted link is not loaded by the browser:
  // the server downloads it, so nothing outside this app is contacted from here.
  useEffect(() => {
    if (!file) return setPreview(null);
    const u = URL.createObjectURL(file);
    setPreview(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  const trimmed = url.trim();
  const ready = file != null || trimmed !== "";
  const save = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setErr(null);
    try {
      if (file) {
        const fd = new FormData();
        fd.set("file", file);
        await api<Game>(`/api/games/${game.id}/art/custom?slot=${slot}`, { method: "POST", body: fd });
      } else {
        await api<Game>(`/api/games/${game.id}/art/custom?slot=${slot}`, { method: "POST", json: { url: trimmed } });
      }
      await invalidateData(qc);
      toast(`${slot === "cover" ? "Cover" : "Banner"} for ${game.title} saved.`);
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`Set ${noun}`}
      sub={`Use your own ${slot === "cover" ? "tall picture" : "wide picture"} for ${game.title}. Lookups won't replace it.`}
      width={460}
      onSubmit={() => void save()}
      footer={
        <>
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={!ready || busy}>
            {busy ? "Saving…" : `Save ${noun}`}
          </button>
        </>
      }
    >
      <div className="field">
        <label htmlFor="cover-url">Image link</label>
        <input id="cover-url" className="inp" type="url" autoComplete="off" placeholder={`https://example.com/${noun}.jpg`} value={url} disabled={file != null} onChange={(e) => (setUrl(e.target.value), setErr(null))} />
        <span className="hint">The server downloads it. JPEG, PNG, WebP, AVIF or GIF, up to 8 MB.</span>
      </div>
      <div className="field" style={{ marginTop: "var(--s-3)" }}>
        <label htmlFor="cover-file">Or choose a file</label>
        <input
          id="cover-file"
          className="inp"
          type="file"
          accept="image/jpeg,image/png,image/webp,image/avif,image/gif"
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            setErr(f && f.size > MAX ? "That image is larger than 8 MB. Use a smaller one." : null);
            setFile(f && f.size <= MAX ? f : null);
          }}
        />
      </div>
      {preview ? <img className="cover-preview" src={preview} alt={`Preview of the new ${noun} for ${game.title}`} /> : null}
      <span className="hint bad" role="alert">
        {err}
      </span>
    </Dialog>
  );
}

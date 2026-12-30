import { useQueryClient } from "@tanstack/react-query";
import { Check, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import type { GameList, GameListDetail } from "@gt/core";
import { useArtRetry } from "../../lib/artRetry.ts";
import { listApi, listCoverUrl } from "../../lib/lists.ts";
import { invalidateData } from "../../lib/optimistic.ts";
import { toast } from "../../lib/undo.ts";
import { Dialog } from "../Dialog.tsx";
import { ListsIcon } from "../icons/OwnIcon.tsx";
import { GameArt, Icon } from "../ui.tsx";

/**
 * A list's cover in the shape of a game banner: your own picture, the chosen game's art, or the first four games.
 * A picture this server doesn't have (restored from a .json backup, say) gives way to the next of these.
 */
export function ListCover({ list }: { list: GameList }) {
  const own = list.coverPicture ? listCoverUrl(list.id, list.coverPicture) : null;
  const retry = useArtRetry(own ? [own] : []);
  const picture = own && !retry.failed(own) ? own : null;
  return (
    <span className="lst-mosaic" aria-hidden="true">
      {picture ? (
        <img className="lst-whole" src={picture} alt="" onLoad={() => retry.loaded(picture)} onError={() => retry.fail(picture)} />
      ) : list.coverGame ? (
        <span className="lst-whole">
          <GameArt game={list.coverGame} variant="card" />
        </span>
      ) : list.covers.length === 0 ? (
        <span className="lst-none">
          <Icon icon={ListsIcon} size={28} />
        </span>
      ) : (
        [0, 1, 2, 3].map((n) => (list.covers[n] ? <GameArt key={n} game={list.covers[n]!} variant="card" /> : <span key={n} className="lst-gap" />))
      )}
    </span>
  );
}

/** The cover in words, for the list's own page. */
export const coverText = (list: GameList): string =>
  list.coverPicture ? "Cover: your own picture" : list.coverGame ? `Cover: art from ${list.coverGame.title}` : "Cover: the first games on the list";

type Kind = "auto" | "game" | "picture";
const KINDS: { id: Kind; label: string }[] = [
  { id: "auto", label: "Automatic, the first four games" },
  { id: "game", label: "A game's art" },
  { id: "picture", label: "Your own picture" },
];
const MAX = 8 * 1024 * 1024;

/** Choose what a list shows as its cover. */
export function ListCoverDialog({ list, open, onClose }: { list: GameListDetail; open: boolean; onClose: () => void }) {
  const id = useId();
  const qc = useQueryClient();
  const [kind, setKind] = useState<Kind>("auto");
  const [gameId, setGameId] = useState<number | null>(null);
  const [url, setUrl] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Filled when the dialog opens, not on later refetches.
  useEffect(() => {
    if (!open) return;
    setKind(list.coverPicture ? "picture" : list.coverGame ? "game" : "auto");
    setGameId(list.coverGame?.id ?? null);
    setUrl("");
    setFile(null);
    setErr(null);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  // A chosen file is previewed from this browser. A pasted link isn't loaded here: the server downloads it.
  useEffect(() => {
    if (!file) return setPreview(null);
    const u = URL.createObjectURL(file);
    setPreview(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  const link = url.trim();
  const ready = kind === "auto" || (kind === "game" ? gameId != null : file != null || link !== "");
  const save = async () => {
    if (!ready || busy) return;
    const same = kind === "auto" ? !list.coverPicture && !list.coverGame : kind === "game" && list.coverGame?.id === gameId;
    if (same) return onClose();
    setBusy(true);
    setErr(null);
    try {
      const saved = kind === "picture" ? await listApi.upload(list.id, file ?? link) : await listApi.cover(list.id, kind === "game" ? gameId : null);
      await invalidateData(qc);
      toast("Changed the cover.", { activityId: saved.activityId });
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
      title="Change cover"
      sub={`What ${list.name} shows on the Lists page and above its games.`}
      width={520}
      onSubmit={() => void save()}
      footer={
        <>
          <button type="button" className="btn ghost" onClick={onClose}>
            <Icon icon={X} />
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={!ready || busy}>
            <Icon icon={Check} />
            {busy ? "Saving…" : "Save cover"}
          </button>
        </>
      }
    >
      <fieldset className="lst-kinds">
        <legend className="sr-only">Cover</legend>
        {KINDS.map((k) => (
          <label key={k.id} className="check">
            <input type="radio" name={`${id}-kind`} checked={kind === k.id} disabled={k.id === "game" && list.items.length === 0} onChange={() => (setKind(k.id), setErr(null))} />
            <span>{k.label}</span>
          </label>
        ))}
      </fieldset>
      {kind === "game" ? (
        <fieldset className="lst-arts">
          <legend className="sr-only">Game</legend>
          {list.items.map(({ game }) => (
            <label key={game.id}>
              <GameArt game={game} variant="card" />
              <span className="check">
                <input type="radio" name={`${id}-game`} checked={gameId === game.id} onChange={() => setGameId(game.id)} />
                <span>{game.title}</span>
              </span>
            </label>
          ))}
        </fieldset>
      ) : null}
      {kind === "picture" ? (
        <div className="lst-form">
          <div className="field">
            <label htmlFor={`${id}-url`}>Image link</label>
            <input id={`${id}-url`} className="inp" type="url" autoComplete="off" placeholder="https://example.com/cover.jpg" value={url} disabled={file != null} onChange={(e) => (setUrl(e.target.value), setErr(null))} />
            <span className="hint">The server downloads it. JPEG, PNG, WebP, AVIF or GIF, up to 8 MB. A wide picture fits best.</span>
          </div>
          <div className="field">
            <label htmlFor={`${id}-file`}>Or choose a file</label>
            <input
              id={`${id}-file`}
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
          {preview ? <img className="lst-preview" src={preview} alt={`Preview of the new cover for ${list.name}`} /> : null}
        </div>
      ) : null}
      <span className="hint bad" role="alert">
        {err}
      </span>
    </Dialog>
  );
}

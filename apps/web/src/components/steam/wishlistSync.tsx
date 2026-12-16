import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { useState } from "react";
import { api, ApiError, type Mutation } from "../../lib/api.ts";
import { useRunAction } from "../../lib/actions.ts";
import { useSettings } from "../../lib/queries.ts";
import { useSteamSyncStatus } from "../../lib/suggestions.ts";
import { toast } from "../../lib/undo.ts";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../ui.tsx";
import "../../styles/steam-wishlist.css";

export interface PendingGame {
  appId: number;
  title: string;
  type: "Game" | "DLC";
  addedOn: string | null;
}

export const pendingKey = ["data", "steam-wishlist-pending"] as const;

/** Steam wishlist games waiting for your decision. A 404 (older server) quietly means none. */
export const usePendingSteamWishlist = () =>
  useQuery({
    queryKey: pendingKey,
    retry: false,
    queryFn: async () => {
      try {
        return (await api<{ items: PendingGame[] }>("/api/steam/wishlist/pending")).items;
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return [];
        throw e;
      }
    },
  });

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Goes to Settings and scrolls to a section once the page has drawn it. */
export function useGoToSettings(section: string) {
  const navigate = useNavigate();
  return () => {
    void navigate({ to: "/settings" });
    let tries = 0;
    const look = () => {
      const el = document.getElementById(section);
      if (el) {
        el.scrollIntoView({ block: "start" });
        // The page may settle its own scroll position just after drawing; go again once.
        setTimeout(() => el.scrollIntoView({ block: "start" }), 300);
      } else if (tries++ < 40) setTimeout(look, 50);
    };
    setTimeout(look, 50);
  };
}

/** "N games on your Steam wishlist aren't here yet · Review", with the dialog to add or ignore them. Nothing when none wait. */
export function SteamWishlistBanner() {
  const q = usePendingSteamWishlist();
  const [open, setOpen] = useState(false);
  const n = q.data?.length ?? 0;
  if (n === 0) return null;
  return (
    <>
      <div className="swl-banner" role="status">
        <Icon icon={Download} />
        <span>
          {n === 1 ? "1 game on your Steam wishlist isn't here yet." : `${n} games on your Steam wishlist aren't here yet.`}
        </span>
        <button type="button" className="btn sm" onClick={() => setOpen(true)}>
          Review
        </button>
      </div>
      {open ? <ReviewDialog games={q.data ?? []} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function ReviewDialog({ games, onClose }: { games: PendingGame[]; onClose: () => void }) {
  const { run, busy } = useRunAction();
  const [picked, setPicked] = useState<Set<number>>(() => new Set(games.map((g) => g.appId)));
  const qc = useQueryClient();
  const list = games;
  const ids = list.filter((g) => picked.has(g.appId)).map((g) => g.appId);
  const add = async (appIds: number[]) => {
    const r = await run(
      () => api<Mutation<{ added: number }>>("/api/steam/wishlist/add", { method: "POST", json: { appIds } }),
      (x: { added: number }) => `Added ${plural(x.added, "game", "games")} from your Steam wishlist.`,
    );
    if (r) onClose();
  };
  const ignore = async (appIds: number[]) => {
    try {
      const r = await api<{ ignored: number }>("/api/steam/wishlist/ignore", { method: "POST", json: { appIds } });
      toast(`Ignored ${plural(r.ignored, "game", "games")}. They won't come back.`);
      await qc.invalidateQueries({ queryKey: ["data"] });
      onClose();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  };
  const toggle = (id: number) =>
    setPicked((cur) => {
      const n = new Set(cur);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  return (
    <Dialog
      open
      onClose={onClose}
      title="Games on your Steam wishlist"
      sub="Add them to your Wishlist, or ignore the ones you don't want. Ignored games never come back."
      width={520}
      footer={
        <>
          <button type="button" className="btn" disabled={busy || ids.length === 0} onClick={() => void ignore(ids)}>
            Ignore {ids.length ? `(${ids.length})` : ""}
          </button>
          <button type="button" className="btn primary" disabled={busy || ids.length === 0} onClick={() => void add(ids)}>
            Add {ids.length ? `(${ids.length})` : ""}
          </button>
        </>
      }
    >
      <div className="swl-tools">
        <button type="button" className="btn ghost sm" onClick={() => setPicked(new Set(list.map((g) => g.appId)))}>
          Select all
        </button>
        <button type="button" className="btn ghost sm" onClick={() => setPicked(new Set())}>
          Select none
        </button>
      </div>
      <ul className="swl-list" aria-label="Steam wishlist games">
        {list.map((g) => (
          <li key={g.appId}>
            <label className="check">
              <input type="checkbox" checked={picked.has(g.appId)} onChange={() => toggle(g.appId)} />
              <span className="swl-t">{g.title}</span>
              {g.type === "DLC" ? <span className="muted">DLC</span> : null}
            </label>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

/** The one-line note under the Wishlist toolbar while Steam sync is on. */
export function SteamSyncNote() {
  const settings = useSettings();
  const status = useSteamSyncStatus(true);
  const go = useGoToSettings("steam");
  const mode = settings.data?.steam.wishlistSync;
  if (!status.data?.configured || !mode || mode === "off") return null;
  return (
    <p className="swl-note">
      {mode === "auto" ? "Synced from your Steam wishlist every 3 hours. " : "New games on your Steam wishlist are checked every 3 hours and wait for your OK. "}
      <button type="button" className="swl-link" onClick={go}>
        Change in Settings
      </button>
    </p>
  );
}

/** A small marker for games Steam wishlist sync added. An icon in tight places (table rows), words where there is room. */
export function FromSteam({ words = false }: { words?: boolean }) {
  return (
    <span className="swl-from" title="From Steam: added by Steam wishlist sync">
      <Icon icon={Download} />
      {words ? <span className="swl-from-t">From Steam</span> : <span className="vh">From Steam</span>}
    </span>
  );
}

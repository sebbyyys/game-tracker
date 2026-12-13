import { MoreHorizontal, Play, RotateCcw, Trash2, X, CircleCheck, Undo2 } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ApiError } from "../lib/api.ts";
import { actions, useRunAction } from "../lib/actions.ts";
import { STATUS_HUE, STATUS_LABEL } from "../lib/nav.ts";
import { artLookingUp } from "../lib/art.ts";
import { useBacklog, useCompleted, useEnrich, useGame, usePlaying } from "../lib/queries.ts";
import "../styles/drawer.css";
import { MarkCompleteDialog } from "./actions/MarkCompleteDialog.tsx";
import { StartPlayingDialog } from "./actions/StartPlayingDialog.tsx";
import { AddTime } from "./actions/AddTime.tsx";
import { AchievementsTab } from "./drawer/AchievementsTab.tsx";
import { ArtBanner, ArtCapsule } from "./drawer/Art.tsx";
import { DetailsTab } from "./drawer/DetailsTab.tsx";
import { HistoryTab } from "./drawer/HistoryTab.tsx";
import { OverviewTab } from "./drawer/OverviewTab.tsx";
import { ReviewTab } from "./drawer/ReviewTab.tsx";
import type { DrawerData } from "./drawer/shared.tsx";
import { Menu, MenuOpt } from "./Menu.tsx";
import { Icon, Pill, Skeleton } from "./ui.tsx";

const TABS = [
  ["overview", "Overview"],
  ["review", "Your review"],
  ["history", "Play history"],
  ["achievements", "Achievements"],
  ["details", "Details"],
] as const;
type TabId = (typeof TABS)[number][0];

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Right-side game detail panel (bottom sheet on phones). Opened by `?game=<id>` over any page. */
export function GameDrawer({ gameId, onClose }: { gameId: number; onClose: () => void }) {
  const ref = useRef<HTMLElement>(null);
  const titleId = useId();
  const [tab, setTab] = useState<TabId>("overview");
  const enrich = useEnrich();
  const game = useGame(gameId, enrich.data?.enabled === true && !enrich.data.paused);
  const backlog = useBacklog();
  const playing = usePlaying();
  const completed = useCompleted();

  // Reset to Overview when another game is opened.
  useEffect(() => setTab("overview"), [gameId]);

  // Focus: move in on open, return to the opener on close. Esc closes; Tab stays inside.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    return () => {
      if (opener && document.contains(opener)) opener.focus();
      else document.getElementById("main")?.focus();
    };
  }, []);
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      // A modal <dialog> (start/complete) or a menu on top handles its own keys.
      const inModal = (e.target as HTMLElement | null)?.closest?.("dialog");
      if (e.key === "Escape" && !inModal && !document.querySelector("dialog[open]")) {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  const trap = (e: KeyboardEvent) => {
    if (e.key !== "Tab" || document.querySelector("dialog[open]")) return;
    const els = [...(ref.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((el) => el.offsetParent !== null);
    const first = els[0];
    const last = els[els.length - 1];
    if (!first || !last) return;
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === ref.current)) (e.preventDefault(), last.focus());
    else if (!e.shiftKey && active === last) (e.preventDefault(), first.focus());
  };

  const data: DrawerData | null = useMemo(() => {
    const detail = game.data;
    if (!detail) return null;
    const id = detail.game.id;
    const p = playing.data?.rows.find((r) => r.game.id === id) ?? null;
    const compRows = (completed.data?.rows ?? []).filter((r) => r.game.id === id);
    const latest = [...detail.completions].sort((a, b) => b.completedOn.localeCompare(a.completedOn) || b.id - a.id)[0] ?? null;
    const c = compRows.find((r) => r.completion?.id === latest?.id) ?? compRows[0] ?? null;
    const bRow = backlog.data?.rows.find((r) => r.game.id === id)?.row ?? null;
    return {
      detail,
      game: detail.game,
      today: backlog.data?.today ?? playing.data?.today ?? completed.data?.today ?? new Date().toISOString().slice(0, 10),
      backlog: bRow,
      pickTies: bRow?.pickRank == null ? 1 : (backlog.data?.rows.filter((r) => r.row.pickRank === bRow.pickRank).length ?? 1),
      playing: p ? { playthrough: p.playthrough, row: p.row } : null,
      completed: c ? { completion: c.completion, row: c.row } : null,
      active: detail.playthroughs.find((x) => x.active) ?? null,
      latest,
      achievements: detail.achievements,
    };
  }, [game.data, backlog.data, playing.data, completed.data]);

  const gone = game.error instanceof ApiError && game.error.status === 404;
  const viewsLoading = backlog.isLoading || playing.isLoading || completed.isLoading;

  const onTabKey = (e: KeyboardEvent) => {
    const i = TABS.findIndex(([id]) => id === tab);
    const n = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : null;
    if (n == null) return;
    e.preventDefault();
    const next = TABS[(n + TABS.length) % TABS.length]![0];
    setTab(next);
    document.getElementById(`dwt-${next}`)?.focus();
  };

  return (
    <>
      <div className="drawer-back" onClick={onClose} aria-hidden="true" />
      <aside ref={ref} className="drawer" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={trap}>
        {gone ? (
          <div className="dw-gone">
            <h2 id={titleId}>This game was deleted.</h2>
            <p>It may have been removed in another tab or by an undo. Nothing else is affected.</p>
            <button className="btn primary" onClick={onClose}>
              Close
            </button>
          </div>
        ) : !data ? (
          <>
            <div className="dw-h">
              <h2 id={titleId} className="vh">
                Loading game
              </h2>
              <div style={{ flex: 1 }}>
                <Skeleton rows={3} height={22} />
              </div>
              <CloseBtn onClose={onClose} />
            </div>
            <div className="dw-b">{game.isError ? <p role="alert">{(game.error as Error).message}</p> : <Skeleton rows={8} height={46} />}</div>
          </>
        ) : (
          <>
            <Header d={data} titleId={titleId} onClose={onClose} lookup={enrich.data?.enabled !== false && !enrich.data?.paused} />
            <div className="dw-tabs" role="tablist" aria-label="Game details" onKeyDown={onTabKey}>
              {TABS.map(([id, label]) => (
                <button key={id} id={`dwt-${id}`} role="tab" type="button" aria-selected={tab === id} aria-controls={`dwp-${id}`} tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)}>
                  {label}
                  {id === "achievements" && data.achievements.length ? <span className="ct2">{data.achievements.length}</span> : null}
                </button>
              ))}
            </div>
            <div className="dw-b" role="tabpanel" id={`dwp-${tab}`} aria-labelledby={`dwt-${tab}`} tabIndex={0} aria-busy={viewsLoading}>
              {tab === "overview" ? <OverviewTab d={data} /> : null}
              {tab === "review" ? <ReviewTab d={data} /> : null}
              {tab === "history" ? <HistoryTab d={data} /> : null}
              {tab === "achievements" ? <AchievementsTab d={data} /> : null}
              {tab === "details" ? <DetailsTab d={data} /> : null}
            </div>
          </>
        )}
      </aside>
    </>
  );
}

function CloseBtn({ onClose, className = "ibtn2" }: { onClose: () => void; className?: string }) {
  return (
    <button type="button" className={className} aria-label="Close game details" onClick={onClose}>
      <Icon icon={X} />
    </button>
  );
}

/** `lookup`: the server is fetching art, so a game with no status yet shows a skeleton rather than the no-art look. */
function Header({ d, titleId, onClose, lookup }: { d: DrawerData; titleId: string; onClose: () => void; lookup: boolean }) {
  const g = d.game;
  const { run, busy } = useRunAction();
  const [dlg, setDlg] = useState<"start" | "complete" | null>(null);
  const [more, setMore] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  const meta = [g.type, g.platform, g.releaseYear].filter((x) => x != null && x !== "");
  const play = d.playing?.playthrough ?? d.active;
  const lookingUp = lookup && artLookingUp(g);
  return (
    <div className="dw-h col dwa">
      <div className="dwa-top">
        <ArtBanner game={g} lookingUp={lookingUp} />
        <CloseBtn onClose={onClose} className="ibtn2 dwa-close" />
      </div>
      <div className="dwa-row">
        <ArtCapsule game={g} lookingUp={lookingUp} />
        <div className="dwa-info">
          <h2 id={titleId} className="dw-title">
            {g.title}
          </h2>
          <div className="dw-meta">
            <Pill hue={STATUS_HUE[g.status]}>{STATUS_LABEL[g.status]}</Pill>
            {meta.map((m, i) => (
              <span key={i}>{m}</span>
            ))}
            {!g.owned ? <span className="mk">Wishlist</span> : null}
          </div>
        </div>
      </div>
      <div className="dw-actions">
        {g.status === "backlog" ? (
          <button className="btn primary" onClick={() => setDlg("start")}>
            <Icon icon={Play} />
            Start playing
          </button>
        ) : null}
        {g.status === "playing" && play ? (
          <>
            <AddTime playthroughId={play.id} title={g.title} compact />
            <button className="btn primary" onClick={() => setDlg("complete")}>
              <Icon icon={CircleCheck} />
              Mark complete
            </button>
            <button className="btn" disabled={busy} onClick={() => void run(() => actions.toBacklog(g.id), `${g.title} moved back to the backlog.`)}>
              <Icon icon={Undo2} />
              Move to backlog
            </button>
          </>
        ) : null}
        {g.status === "completed" ? (
          <button className="btn primary" onClick={() => setDlg("start")}>
            <Icon icon={RotateCcw} />
            Play again
          </button>
        ) : null}
        <button ref={moreRef} type="button" className="btn ml-auto" aria-haspopup="menu" aria-expanded={more} onClick={() => setMore((m) => !m)}>
          <Icon icon={MoreHorizontal} />
          More
        </button>
        <Menu anchor={moreRef.current} open={more} onClose={() => setMore(false)} label="More actions" align="end">
          <MenuOpt
            onSelect={() => {
              setMore(false);
              void run(() => actions.deleteGame(g.id), `${g.title} deleted.`).then((r) => r && onClose());
            }}
          >
            <Icon icon={Trash2} /> Delete game
          </MenuOpt>
        </Menu>
      </div>
      {dlg === "start" ? <StartPlayingDialog game={g} onClose={() => setDlg(null)} /> : null}
      {dlg === "complete" ? <MarkCompleteDialog game={g} playthrough={play} today={d.today} onClose={() => setDlg(null)} /> : null}
    </div>
  );
}

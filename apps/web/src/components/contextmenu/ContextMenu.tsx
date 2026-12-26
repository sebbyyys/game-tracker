import { useQueryClient } from "@tanstack/react-query";
import { BookmarkPlus, BookOpen, Check, ChevronRight, Copy, ExternalLink, Flag, FolderInput, Lock, Merge, Pencil, PinOff, Plus, RefreshCw, Star, StickyNote, Target, Trash2, Unlock, X, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../ui.tsx";
import { LogTimeDialog } from "../actions/LogTimeDialog.tsx";
import { AddToListDialog } from "../lists/AddToList.tsx";
import { MarkCompleteDialog } from "../actions/MarkCompleteDialog.tsx";
import { StoryDialog } from "../actions/StoryDialog.tsx";
import { MergeDialog } from "../merge/MergeDialog.tsx";
import { StartPlayingDialog } from "../actions/StartPlayingDialog.tsx";
import { openAchievementsView, useTargetActions } from "../achievements/targetActions.ts";
import { openAddGame, useEditGame } from "../editor/store.ts";
import { actions, continuedText, useRunAction } from "../../lib/actions.ts";
import { api } from "../../lib/api.ts";
import {
  PAGE_STATUS, buildAchievementMenu, buildAreaMenu, buildBulkMenu, buildGameMenu, externalLinks, focusable, type AchInfo, type GameInfo, type MenuEntry, type MenuItem,
} from "../../lib/contextmenu.ts";
import { getPinned, setPinned } from "../../lib/pin.ts";
import { keys, queryOptions } from "../../lib/queries.ts";
import { storyAction } from "../../lib/story.ts";
import { selectionWith } from "../../lib/selectedGames.ts";
import { useTimer, useTimerActions } from "../../lib/time.ts";
import type { Game, GameDetail, Playthrough } from "../../lib/types.ts";
import { toast } from "../../lib/undo.ts";
import { useOpenGame } from "../../router.tsx";
import { AchievementsIcon, AgainIcon, BacklogIcon, CompletedIcon, DropIcon, ListsIcon, PauseIcon, PinIcon, PlayingIcon, StartIcon, TimeIcon, WishlistIcon } from "../icons/OwnIcon.tsx";
import { useSteamReady, useSteamSyncGame } from "../../lib/steam-sync.ts";
import "../../styles/contextmenu.css";

const ICONS: Record<string, LucideIcon> = {
  open: PlayingIcon, edit: Pencil, playing: PlayingIcon, start: StartIcon, again: AgainIcon, completed: CompletedIcon, backlog: BacklogIcon, wishlist: WishlistIcon, move: FolderInput, pin: PinIcon, trophy: AchievementsIcon, clock: TimeIcon, timer: TimeIcon, pause: PauseIcon, drop: DropIcon,
  external: ExternalLink, copy: Copy, merge: Merge, trash: Trash2, flag: Flag, star: Star, lock: Lock, check: Unlock, plus: Plus, lists: ListsIcon, add: BookmarkPlus, sync: RefreshCw, note: StickyNote, story: BookOpen, hundred: Target,
};

type Source =
  | { kind: "game"; game: Game; playthrough: Playthrough | null }
  | { kind: "bulk"; ids: number[]; titles: string[]; games: { id: number; title: string }[] }
  | { kind: "ach"; ach: AchInfo }
  | { kind: "area" }
  | { kind: "error" };

interface OpenMenu {
  x: number;
  y: number;
  label: string;
  items: MenuItem[];
  src: Source;
  /** Where focus goes back to on Esc. */
  returnTo: HTMLElement | null;
  /** Opened from the keyboard: focus the first item straight away. */
  byKey: boolean;
}

const GAME_SEL = "[data-game-id]";
const ACH_SEL = "[data-achievement-id]";
const NATIVE_SEL = "input:not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable=''], [contenteditable='true'], a[href]";
const AREA_SKIP = "button, th, thead, dialog, [role=dialog], [role=menu], [role=tab], [role=tablist], nav, aside, header, label, summary, .toasts, .bbar";

/** Copy that also works on a plain-http page (a home server on the LAN), where navigator.clipboard is missing. */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the old way */
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.cssText = "position:fixed;left:-9999px;top:0";
  document.body.append(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

const asInfo = (g: Game): GameInfo => ({ id: g.id, title: g.title, status: g.status, owned: g.owned, steamAppId: g.steamAppId, backloggdUrl: g.backloggdUrl, hltbUrl: g.hltbUrl });

/** One app-wide right-click menu for games and achievements. Mounted once, in the Shell. */
export function ContextMenuHost() {
  const qc = useQueryClient();
  const { run } = useRunAction();
  const targets = useTargetActions();
  const timer = useTimer();
  const timerRef = useRef(timer);
  timerRef.current = timer;
  const timerActions = useTimerActions();
  const syncFromSteam = useSteamSyncGame();
  const steamReady = useRef(false);
  steamReady.current = useSteamReady().ready;
  const openGame = useOpenGame();
  const editGame = useEditGame();
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const [starting, setStarting] = useState<Game | null>(null);
  const [logging, setLogging] = useState<{ ptId: number; title: string } | null>(null);
  const [completing, setCompleting] = useState<{ game: Game; playthrough: Playthrough | null } | null>(null);
  const [storying, setStorying] = useState<{ game: Game; playthrough: Playthrough } | null>(null);
  const [merging, setMerging] = useState<number | null>(null);
  const [listing, setListing] = useState<{ id: number; title: string }[] | null>(null);
  const [deleting, setDeleting] = useState<{ ids: number[]; title: string } | null>(null);
  const seq = useRef(0);
  const lastOpen = useRef(0);
  const swallowClickUntil = useRef(0);

  const show = useCallback((m: OpenMenu) => {
    lastOpen.current = Date.now();
    setMenu(m);
  }, []);

  const openFor = useCallback(
    async (el: HTMLElement | null, x: number, y: number, byKey: boolean, area?: boolean) => {
      const mine = ++seq.current;
      const returnTo = (document.activeElement as HTMLElement | null) ?? null;
      const base = { x, y, returnTo, byKey };
      const ach = el?.closest<HTMLElement>(ACH_SEL);
      if (ach) {
        const a: AchInfo = {
          id: Number(ach.dataset.achievementId),
          name: ach.dataset.achName ?? "",
          target: ach.dataset.achTarget === "1",
          unlocked: ach.dataset.state === "unlocked",
          manual: ach.dataset.achManual === "1",
        };
        show({ ...base, label: a.name || "Achievement", items: buildAchievementMenu(a), src: { kind: "ach", ach: a } });
        return;
      }
      const row = el?.closest<HTMLElement>(GAME_SEL);
      if (row) {
        const id = Number(row.dataset.gameId);
        // Tables and galleries mark a selected game "is-sel"; Now playing marks it "picked".
        const mark = ["is-sel", "picked"].find((c) => row.classList.contains(c));
        if (mark) {
          // A long table has only some of its rows in the page, so the selection bar's list comes first.
          const ids = selectionWith(id) ?? [...new Set([...document.querySelectorAll<HTMLElement>(`${GAME_SEL}.${mark}`)].map((r) => Number(r.dataset.gameId)))];
          if (ids.length > 1) {
            // Titles are looked up before the menu shows, so "Copy titles" can write to the clipboard straight from its tap.
            const index = await qc.fetchQuery(queryOptions.gameIndex()).catch(() => []);
            if (mine !== seq.current) return;
            const byId = new Map(index.map((g) => [g.id, g.title]));
            const titles = ids.flatMap((i) => byId.get(i) ?? []);
            const games = ids.map((i) => ({ id: i, title: byId.get(i) ?? "" }));
            show({ ...base, label: `${ids.length} games`, items: buildBulkMenu(ids.length, { playing: mark === "picked" }), src: { kind: "bulk", ids, titles, games } });
            return;
          }
        }
        try {
          const d = await qc.fetchQuery({ queryKey: keys.game(id), queryFn: () => api<GameDetail>(`/api/games/${id}`), staleTime: 4000 });
          if (mine !== seq.current) return;
          const playthrough = d.playthroughs.find((p) => p.active) ?? null;
          const latest = [...d.completions].sort((a, b) => b.completedOn.localeCompare(a.completedOn) || b.id - a.id)[0];
          const items = buildGameMenu(asInfo(d.game), {
            pinned: getPinned(),
            timer: timerRef.current?.gameId ?? null,
            steam: steamReady.current,
            story: storyAction(playthrough),
            continue100: !!latest && !latest.hundredPercent,
          });
          show({ ...base, label: d.game.title, items, src: { kind: "game", game: d.game, playthrough } });
        } catch {
          if (mine !== seq.current) return;
          show({ ...base, label: "Game", items: [{ kind: "item", id: "error", label: "Couldn't load this game", disabled: true }], src: { kind: "error" } });
        }
        return;
      }
      if (area) show({ ...base, label: "Page", items: buildAreaMenu(), src: { kind: "area" } });
    },
    [qc, show],
  );

  // The document-level listeners.
  useEffect(() => {
    const onContext = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t?.closest) return;
      if (t.closest(".cm")) {
        e.preventDefault();
        return;
      }
      if (e.shiftKey || t.closest(NATIVE_SEL)) return;
      if (Date.now() - lastOpen.current < 800) {
        e.preventDefault(); // a long press already opened it
        return;
      }
      if (t.closest("dialog[open], [role=dialog]")) return;
      const hit = t.closest(`${ACH_SEL}, ${GAME_SEL}`);
      if (hit) {
        e.preventDefault();
        void openFor(hit as HTMLElement, e.clientX, e.clientY, false);
        return;
      }
      const main = document.getElementById("main");
      const path = window.location.pathname.replace(/\/$/, "");
      if (main?.contains(t) && PAGE_STATUS[path] && !t.closest(AREA_SKIP)) {
        e.preventDefault();
        void openFor(null, e.clientX, e.clientY, false, true);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (!(e.key === "ContextMenu" || (e.shiftKey && e.key === "F10"))) return;
      const a = document.activeElement as HTMLElement | null;
      if (a?.closest(".cm")) return;
      if (a?.closest("input:not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable='true']")) return;
      const el = a?.closest<HTMLElement>(`${ACH_SEL}, ${GAME_SEL}`) ?? document.querySelector<HTMLElement>(`tr.is-kb${GAME_SEL}`);
      if (!el) return;
      e.preventDefault();
      e.stopPropagation();
      const r = el.getBoundingClientRect();
      void openFor(el, Math.min(r.left + 32, r.right - 8), Math.min(r.top + r.height / 2, r.bottom - 4), true);
    };
    // Long press on a touch screen (iOS never sends contextmenu; Android does, and lastOpen de-duplicates).
    let timer = 0;
    let start: { x: number; y: number } | null = null;
    const cancel = () => {
      window.clearTimeout(timer);
      start = null;
    };
    const onDown = (e: PointerEvent) => {
      cancel();
      if (e.pointerType !== "touch") return;
      const t = e.target as HTMLElement | null;
      const hit = t?.closest<HTMLElement>(`${ACH_SEL}, ${GAME_SEL}`);
      if (!hit || t?.closest("input, textarea, select, a[href]")) return;
      start = { x: e.clientX, y: e.clientY };
      timer = window.setTimeout(() => {
        if (!start || Date.now() - lastOpen.current < 800) return;
        swallowClickUntil.current = Date.now() + 700;
        void openFor(hit, start.x, start.y, false);
        start = null;
      }, 500);
    };
    const onMove = (e: PointerEvent) => {
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) cancel();
    };
    const onClick = (e: MouseEvent) => {
      if (Date.now() < swallowClickUntil.current) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener("contextmenu", onContext);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown, { passive: true });
    document.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("pointerup", cancel, { passive: true });
    document.addEventListener("pointercancel", cancel, { passive: true });
    document.addEventListener("scroll", cancel, { capture: true, passive: true });
    document.addEventListener("click", onClick, true);
    return () => {
      cancel();
      document.removeEventListener("contextmenu", onContext);
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", cancel);
      document.removeEventListener("pointercancel", cancel);
      document.removeEventListener("scroll", cancel, { capture: true });
      document.removeEventListener("click", onClick, true);
    };
  }, [openFor]);

  const close = useCallback((restore: boolean) => {
    seq.current++;
    setMenu((m) => {
      if (m && restore && m.returnTo && document.contains(m.returnTo)) queueMicrotask(() => m.returnTo?.focus({ preventScroll: true }));
      return null;
    });
  }, []);

  const act = useCallback(
    async (id: string, src: Source) => {
      const ids = src.kind === "bulk" ? src.ids : src.kind === "game" ? [src.game.id] : [];
      const n = `${ids.length} ${ids.length === 1 ? "game" : "games"}`;
      if (src.kind === "game") {
        const g = src.game;
        switch (id) {
          case "open": return openGame(g.id);
          case "edit": return editGame(g.id, "game");
          case "note": return editGame(g.id, "note");
          case "start": return setStarting(g);
          case "timer:start": return void timerActions.start(g.id, g.title);
          case "timer:stop": return void timerActions.stop();
          case "logtime":
            if (!src.playthrough) return toast("Couldn't find the current playthrough. Open the game and try again.", { tone: "error" });
            return setLogging({ ptId: src.playthrough.id, title: g.title });
          case "complete":
          case "move:completed": return setCompleting({ game: g, playthrough: src.playthrough });
          case "story":
            if (!src.playthrough) return toast("Couldn't find the current playthrough. Open the game and try again.", { tone: "error" });
            return setStorying({ game: g, playthrough: src.playthrough });
          case "continue100": return void run(() => actions.continue100(g.id), continuedText(g.title));
          case "shelve": return void run(() => actions.endRun(g.id, "shelved"), `${g.title} shelved. Start it again to continue the run.`);
          case "drop": return void run(() => actions.endRun(g.id, "dropped"), `${g.title} dropped. Start it again to continue the run.`);
          case "move:playing": return setStarting(g);
          case "move:backlog":
            if (g.status === "backlog") return void run(() => actions.bulkUpdate([g.id], { owned: true }), `${g.title} moved to the backlog.`);
            return void run(() => actions.toBacklog(g.id), `${g.title} moved to the backlog.`);
          case "move:wishlist": return void run(() => actions.bulkUpdate([g.id], { owned: false }), `${g.title} moved to the wishlist.`);
          case "pin": setPinned(g.id); return toast(`${g.title} is pinned to the top of Now playing.`);
          case "unpin": setPinned(null); return toast(`${g.title} is no longer pinned.`);
          case "achievements": return openAchievementsView(g.id);
          case "steam-sync": return void syncFromSteam(g.id);
          case "copy": return void ((await copyText(g.title)) ? toast("Copied the title.") : toast("Couldn't copy. Select the title and copy it by hand.", { tone: "error" }));
          case "merge": return setMerging(g.id);
          case "lists": return setListing([{ id: g.id, title: g.title }]);
          case "delete": return setDeleting({ ids: [g.id], title: g.title });
        }
        if (id.startsWith("link:")) {
          const url = externalLinks(asInfo(g))[id.slice(5) as "steam" | "backloggd" | "hltb"];
          if (url) window.open(url, "_blank", "noopener,noreferrer");
        }
        return;
      }
      if (src.kind === "bulk") {
        if (id === "bulk:delete") return setDeleting({ ids, title: n });
        if (id === "bulk:lists") return setListing(src.games);
        if (id === "bulk:copy") {
          const { titles } = src;
          return void (titles.length && (await copyText(titles.join("\n"))) ? toast(`Copied ${titles.length} titles.`) : toast("Couldn't copy.", { tone: "error" }));
        }
        if (id.startsWith("bulk:priority:")) {
          const v = id.slice("bulk:priority:".length);
          return void run(() => actions.bulkUpdate(ids, { priority: v === "none" ? null : v }), `Priority ${v === "none" ? "cleared" : `set to ${v.toLowerCase()}`} for ${n}.`);
        }
        if (id.startsWith("bulk:owned:")) {
          const owned = id.endsWith("true");
          return void run(() => actions.bulkUpdate(ids, { owned }), `${n} marked ${owned ? "owned" : "as wishlist"}.`);
        }
        return;
      }
      if (src.kind === "ach") {
        const a = src.ach;
        if (id === "ach:target") return void targets.setTarget(a, true);
        if (id === "ach:untarget") return void targets.setTarget(a, false);
        if (id === "ach:unlock") return void targets.setUnlocked(a, true);
        if (id === "ach:lock") return void targets.setUnlocked(a, false);
        if (id === "ach:copy") return void ((await copyText(a.name)) ? toast("Copied the name.") : toast("Couldn't copy.", { tone: "error" }));
        return;
      }
      if (src.kind === "area" && id === "area:add") openAddGame();
    },
    [editGame, openGame, qc, run, targets, syncFromSteam],
  );

  const confirmDelete = async () => {
    const d = deleting;
    if (!d) return;
    const r = await run(
      () => actions.bulkDelete(d.ids),
      d.ids.length === 1 ? `Deleted ${d.title}.` : `Deleted ${d.ids.length} games.`,
    );
    if (r) setDeleting(null);
  };

  return (
    <>
      {menu ? <MenuView key={`${menu.x}:${menu.y}:${lastOpen.current}`} menu={menu} onClose={close} onPick={(id) => { const src = menu.src; close(false); void act(id, src); }} /> : null}
      {logging ? <LogTimeDialog playthroughId={logging.ptId} title={logging.title} onClose={() => setLogging(null)} /> : null}
      {merging != null ? <MergeDialog aId={merging} bId={null} onClose={() => setMerging(null)} /> : null}
      {listing ? <AddToListDialog games={listing} onClose={() => setListing(null)} /> : null}
      {starting ? <StartPlayingDialog game={starting} onClose={() => setStarting(null)} /> : null}
      {completing ? <MarkCompleteDialog game={completing.game} playthrough={completing.playthrough} today={new Date().toLocaleDateString("sv")} onClose={() => setCompleting(null)} /> : null}
      {storying ? <StoryDialog game={storying.game} playthrough={storying.playthrough} today={new Date().toLocaleDateString("sv")} onClose={() => setStorying(null)} /> : null}
      <Dialog
        open={deleting != null}
        onClose={() => setDeleting(null)}
        title={deleting && deleting.ids.length > 1 ? `Delete ${deleting.ids.length} games?` : "Delete this game?"}
        width={440}
        onSubmit={() => void confirmDelete()}
        footer={
          <>
            <button type="button" className="btn ghost" data-autofocus onClick={() => setDeleting(null)}>
              <Icon icon={X} />
              Cancel
            </button>
            <button type="submit" className="btn danger">
              <Icon icon={Trash2} />
              Delete
            </button>
          </>
        }
      >
        <p>{deleting && deleting.ids.length === 1 ? deleting.title : deleting ? `${deleting.ids.length} games will be deleted.` : ""}</p>
        <p className="muted">You can undo this from the toast or the activity log.</p>
      </Dialog>
    </>
  );
}

function MenuView({ menu, onClose, onPick }: { menu: OpenMenu; onClose: (restore: boolean) => void; onPick: (id: string) => void }) {
  const root = useRef<HTMLDivElement>(null);
  const [sub, setSub] = useState<string | null>(null);

  // Show in the top layer, then keep it on screen.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    try {
      el.showPopover();
    } catch {
      /* .cm is position: fixed anyway */
    }
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = Math.max(8, Math.min(menu.x, window.innerWidth - w - 8));
    const top = Math.max(8, menu.y + h > window.innerHeight - 8 ? Math.max(8, menu.y - h) : menu.y);
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.setProperty("--ox", menu.x > left ? "100%" : "0");
    el.style.setProperty("--oy", top < menu.y ? "100%" : "0");
    el.focus({ preventScroll: true });
    if (menu.byKey) el.querySelector<HTMLElement>(".cm-list > .cm-it:not([aria-disabled=true]) > .opt, .cm-list > .opt:not([aria-disabled=true])")?.focus({ preventScroll: true });
  }, [menu]);

  // Flip a submenu to the left when it would leave the screen.
  useLayoutEffect(() => {
    const s = root.current?.querySelector<HTMLElement>(".cm-sub.open");
    if (!s) return;
    s.classList.remove("flip");
    const r = s.getBoundingClientRect();
    if (r.right > window.innerWidth - 8) s.classList.add("flip");
    if (r.bottom > window.innerHeight - 8) s.style.top = `${-(r.bottom - window.innerHeight + 8) - 6}px`;
  }, [sub]);

  // Dismiss on an outside click, scroll, resize or losing the window.
  useEffect(() => {
    const down = (e: Event) => {
      if (!(e.target as HTMLElement | null)?.closest?.(".cm")) onClose(false);
    };
    // Layout settling right after opening (a bar sliding in, a list re-measuring) can scroll something; that must not dismiss the menu.
    const opened = Date.now();
    const away = (e: Event) => {
      if (e.type === "scroll" && Date.now() - opened < 400) return;
      if (!(e.target as HTMLElement | null)?.closest?.(".cm")) onClose(false);
    };
    const gone = () => onClose(false);
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("wheel", away, { capture: true, passive: true });
    document.addEventListener("scroll", away, true);
    window.addEventListener("resize", gone);
    window.addEventListener("blur", gone);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("wheel", away, true);
      document.removeEventListener("scroll", away, true);
      window.removeEventListener("resize", gone);
      window.removeEventListener("blur", gone);
    };
  }, [onClose]);

  const levelOf = (el: Element | null) => el?.closest<HTMLElement>(".cm-list") ?? root.current;
  const optsOf = (list: HTMLElement | null) =>
    list ? [...list.querySelectorAll<HTMLElement>(":scope > .opt:not([aria-disabled=true]), :scope > .cm-it > .opt:not([aria-disabled=true])")] : [];

  const typed = useRef({ s: "", t: 0 });
  const onKeyDown = (e: React.KeyboardEvent) => {
    const k = e.key;
    const cur = document.activeElement as HTMLElement | null;
    const list = levelOf(cur);
    const inSub = !!cur?.closest(".cm-sub");
    const opts = optsOf(list);
    const i = cur ? opts.indexOf(cur) : -1;
    const go = (el: HTMLElement | undefined) => {
      e.preventDefault();
      el?.focus({ preventScroll: true });
    };
    e.stopPropagation();
    if (k === "ArrowDown") return go(opts[i < 0 ? 0 : (i + 1) % opts.length]);
    if (k === "ArrowUp") return go(opts[i < 0 ? opts.length - 1 : (i - 1 + opts.length) % opts.length]);
    if (k === "Home") return go(opts[0]);
    if (k === "End") return go(opts[opts.length - 1]);
    if (k === "Escape") {
      e.preventDefault();
      if (inSub && sub) {
        const parent = root.current?.querySelector<HTMLElement>(`[data-cm-id="${sub}"]`);
        setSub(null);
        parent?.focus({ preventScroll: true });
        return;
      }
      return onClose(true);
    }
    if (k === "Tab") {
      e.preventDefault();
      return onClose(true);
    }
    if (k === "ArrowRight" && cur?.getAttribute("aria-haspopup")) {
      e.preventDefault();
      setSub(cur.dataset.cmId ?? null);
      requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(".cm-sub.open .opt:not([aria-disabled=true])")?.focus({ preventScroll: true }));
      return;
    }
    if (k === "ArrowLeft" && inSub) {
      e.preventDefault();
      const parent = root.current?.querySelector<HTMLElement>(`[data-cm-id="${sub}"]`);
      setSub(null);
      parent?.focus({ preventScroll: true });
      return;
    }
    if ((k === "Enter" || k === " ") && cur?.classList.contains("opt")) {
      e.preventDefault();
      cur.click();
      return;
    }
    if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && opts.length) {
      const now = Date.now();
      typed.current.s = now - typed.current.t > 700 ? k.toLowerCase() : typed.current.s + k.toLowerCase();
      typed.current.t = now;
      const s = typed.current.s;
      const start = s.length === 1 ? i + 1 : Math.max(i, 0);
      const order = [...opts.slice(start), ...opts.slice(0, start)];
      const hit = order.find((o) => (o.textContent ?? "").trim().toLowerCase().startsWith(s));
      if (hit) go(hit);
    }
  };

  const render = (items: MenuItem[], depth: number) =>
    items.map((it, n) => {
      if (it.kind === "sep") return <div key={`s${n}`} className="cm-sep" role="separator" />;
      if (it.kind === "header") return <div key={`h${n}`} className="mh cm-head">{it.label}</div>;
      return <Entry key={it.id} it={it} depth={depth} sub={sub} setSub={setSub} onPick={onPick} render={render} />;
    });

  return (
    <div ref={root} popover="manual" className="menu cm" role="menu" aria-label={`Actions for ${menu.label}`} tabIndex={-1} onKeyDown={onKeyDown} onContextMenu={(e) => e.preventDefault()}>
      <div className="cm-list">{render(menu.items, 0)}</div>
    </div>
  );
}

function Entry({ it, depth, sub, setSub, onPick, render }: { it: MenuEntry; depth: number; sub: string | null; setSub: (s: string | null) => void; onPick: (id: string) => void; render: (items: MenuItem[], depth: number) => React.ReactNode }) {
  const ico = it.icon ? ICONS[it.icon] : undefined;
  const parent = !!it.children;
  const open = parent && sub === it.id;
  return (
    <div className="cm-it" onMouseEnter={() => (depth === 0 ? setSub(parent && !it.disabled ? it.id : null) : undefined)}>
      <button
        type="button"
        className={`opt cm-opt${it.danger ? " danger" : ""}`}
        role={it.checked !== undefined && !parent ? "menuitemradio" : "menuitem"}
        aria-checked={it.checked !== undefined && !parent ? it.checked : undefined}
        aria-disabled={it.disabled ? true : undefined}
        aria-haspopup={parent ? "menu" : undefined}
        aria-expanded={parent ? open : undefined}
        data-cm-id={it.id}
        tabIndex={-1}
        onClick={() => {
          if (it.disabled) return;
          if (parent) setSub(open ? null : it.id);
          else onPick(it.id);
        }}
      >
        <span className="cm-ic" aria-hidden="true">{ico ? <Icon icon={ico} small /> : null}</span>
        <span className="cm-l">{it.label}</span>
        {it.shortcut ? <kbd className="cm-k">{it.shortcut}</kbd> : null}
        {it.checked && !parent ? <Icon icon={Check} className="cm-ck" /> : null}
        {parent ? <Icon icon={ChevronRight} className="cm-ch" /> : null}
      </button>
      {parent ? (
        <div className={`cm-sub${open ? " open" : ""}`} role="menu" aria-label={it.label} hidden={!open}>
          <div className="cm-list">{open ? render(it.children!, depth + 1) : null}</div>
        </div>
      ) : null}
    </div>
  );
}

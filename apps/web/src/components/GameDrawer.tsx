import { lazy, Suspense, useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { useOpenIn } from "../lib/openGames.ts";
import { useStyle } from "../lib/theme.ts";
import { usePhone } from "../lib/use-media.ts";
import "../styles/drawer.css";
import { DrawerSkeleton } from "./drawer/Skeleton.tsx";
import { useSheetDrag } from "./drawer/useSheetDrag.ts";

const loadPanel = () => import("./drawer/DrawerPanel.tsx");
const DrawerPanel = lazy(loadPanel);

let warm: Promise<unknown> | null = null;
/**
 * Start downloading the drawer's code. Call it on hover or focus of anything that opens a game (rows, cards, links), so the
 * first click finds it loaded. Safe to call any number of times. The first pointer or key press anywhere also triggers it.
 */
export function preloadGameDrawer(): void {
  warm ??= loadPanel().catch(() => (warm = null));
}
if (typeof window !== "undefined") {
  const once = () => {
    preloadGameDrawer();
    for (const ev of ["pointerdown", "pointermove", "keydown", "touchstart"]) window.removeEventListener(ev, once, true);
  };
  for (const ev of ["pointerdown", "pointermove", "keydown", "touchstart"]) window.addEventListener(ev, once, { capture: true, passive: true });
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Game detail panel, opened by `?game=<id>` over any page: at the side or in a window in the middle (the "Open games"
 * setting), and always a bottom sheet on phones.
 * This shell is small and always in the entry chunk; the panel inside is lazy. The shell owns focus, Esc, the Tab trap and
 * the exit: when it unmounts it leaves an inert copy behind that plays the exit animation, then removes itself.
 */
export function GameDrawer({ gameId, onClose }: { gameId: number; onClose: () => void }) {
  const openIn = useOpenIn(useStyle());
  const phone = usePhone();
  const mid = openIn === "middle" && !phone;
  return (
    <DrawerShell onClose={onClose} mid={mid} game={gameId} detents>
      {(titleId) => (
        <Suspense fallback={<DrawerSkeleton titleId={titleId} onClose={onClose} />}>
          <DrawerPanel gameId={gameId} onClose={onClose} titleId={titleId} mid={mid} />
        </Suspense>
      )}
    </DrawerShell>
  );
}

/**
 * The drawer's frame, shared with the Add game sheet so both open the same way. `children` gets the id the dialog is named by.
 * `detents`: the phone sheet also rests at half height (see useSheetDrag).
 */
export function DrawerShell({ onClose, mid = false, game, detents = false, children }: { onClose: () => void; mid?: boolean; game?: number; detents?: boolean; children: (titleId: string) => ReactNode }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLElement>(null);
  const titleId = useId();

  // Focus: move in on open, return to the opener on close. Esc closes; Tab stays inside.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const panel = ref.current!;
    panel.focus({ preventScroll: true });
    // Loading replaces the window's content. A focused control that goes with it leaves focus on the page, so take it back.
    let held: Node = panel;
    const note = (e: FocusEvent) => (held = e.target as Node);
    const kept = new MutationObserver(() => {
      if (!held.isConnected && document.activeElement === document.body && !document.querySelector("dialog[open]")) panel.focus({ preventScroll: true });
    });
    panel.addEventListener("focusin", note);
    kept.observe(panel, { childList: true, subtree: true });
    return () => {
      kept.disconnect();
      panel.removeEventListener("focusin", note);
      if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
      else document.getElementById("main")?.focus({ preventScroll: true });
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
      // Focus can still end up on the page (a blur, a press on a toast), where the trap below can't see it.
      if (e.key === "Tab" && document.activeElement === document.body && !document.querySelector("dialog[open]")) {
        e.preventDefault();
        ref.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Exit animation. React removes the drawer at once, so leave a clone that fades and slides out, then drop it.
  useEffect(() => {
    const node = rootRef.current;
    if (!node) return;
    return () => {
      if (node.isConnected) return; // StrictMode's rehearsal unmount, not a real one
      const ghost = node.cloneNode(true) as HTMLElement;
      ghost.classList.add("dw-ghost");
      ghost.setAttribute("aria-hidden", "true");
      ghost.inert = true;
      ghost.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
      document.body.append(ghost);
      const drop = () => ghost.remove();
      // animationend bubbles, so only the drawer's own animation counts (not a tab underline finishing inside it).
      ghost.querySelector(".drawer")?.addEventListener("animationend", (e) => e.target === e.currentTarget && drop());
      setTimeout(drop, 800);
    };
  }, []);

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

  const sheet = useSheetDrag(ref, { phone: usePhone(), detents, onClose });

  return (
    <div ref={rootRef} className={mid ? "dw-root dw-mid" : "dw-root"}>
      <div className="drawer-back" onClick={onClose} aria-hidden="true" />
      <aside ref={ref} className="drawer dw" data-game={game} data-detent={sheet.detent} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={trap} onFocus={sheet.onFocus}>
        <div className="dw-grab" aria-hidden="true" />
        {children(titleId)}
      </aside>
    </div>
  );
}

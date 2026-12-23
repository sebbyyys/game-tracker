import { useCallback, useSyncExternalStore } from "react";
import { useOpenGame } from "../../router.tsx";

/**
 * Two tiny stores that let any button open the one game editor without prop drilling:
 * "edit" opens the game drawer on its Edit tab at a section; "add" opens the Add game sheet.
 */
export type EditorSection = "game" | "play" | "completion" | "prices" | "achievements" | "runs";
/** A section of the editor, or "note": the Runs tab with the form for a new note open. */
export type EditTarget = EditorSection | "note";
export type AddStatus = "backlog" | "playing" | "completed" | "wishlist";

interface EditIntent {
  gameId: number;
  section: EditTarget;
  n: number;
}
let edit: EditIntent | null = null;
let editN = 0;
const editListeners = new Set<() => void>();

const subscribe = (set: Set<() => void>) => (l: () => void) => {
  set.add(l);
  return () => set.delete(l);
};

/** Open the editor on a game (the drawer's Edit tab), scrolled to a section. */
export function useEditGame() {
  const open = useOpenGame();
  return useCallback(
    (gameId: number, section: EditTarget = "game") => {
      edit = { gameId, section, n: ++editN };
      editListeners.forEach((l) => l());
      open(gameId);
    },
    [open],
  );
}

/** Forget the request once the drawer has acted on it, so opening the game later starts on Overview. */
export function clearEditIntent() {
  if (!edit) return;
  edit = null;
  editListeners.forEach((l) => l());
}

/** The latest request to edit this game, or null. The drawer reads it when it opens or when a new request arrives. */
export function useEditIntent(gameId: number): EditIntent | null {
  const cur = useSyncExternalStore(subscribe(editListeners), () => edit);
  return cur && cur.gameId === gameId ? cur : null;
}

export interface AddRequest {
  status: AddStatus;
  /** A title or pasted link to search for straight away. */
  query: string;
  n: number;
}
let add: AddRequest | null = null;
let addN = 0;
const addListeners = new Set<() => void>();

const closeAdd = () => {
  add = null;
  addListeners.forEach((l) => l());
};

/** Where "Add game" should start, going by the page you are on. */
function statusForPage(): AddStatus {
  const p = typeof window === "undefined" ? "" : window.location.pathname;
  if (p.endsWith("/wishlist")) return "wishlist";
  if (p.endsWith("/playing")) return "playing";
  if (p.endsWith("/completed")) return "completed";
  return "backlog";
}

/** Open the Add game sheet. Without a status it starts on the one that matches the current page. */
export function openAddGame(opts: { status?: AddStatus; query?: string } = {}) {
  add = { status: opts.status ?? statusForPage(), query: opts.query ?? "", n: ++addN };
  addListeners.forEach((l) => l());
}

export function useAddGame() {
  return openAddGame;
}

export function useAddRequest(): [AddRequest | null, () => void] {
  const cur = useSyncExternalStore(subscribe(addListeners), () => add);
  return [cur, closeAdd];
}

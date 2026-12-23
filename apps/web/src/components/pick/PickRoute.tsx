import { useNavigate, useSearch } from "@tanstack/react-router";
import { lazy, Suspense, useCallback } from "react";
import { Icon } from "../ui.tsx";
import { PickIcon } from "../icons/OwnIcon.tsx";

const loadPick = () => import("./PickDialog.tsx").then((m) => ({ default: m.PickDialog }));
const PickDialog = lazy(loadPick);
/** Start downloading the dialog (hover or focus on the Pick button). */
export const preloadPick = () => void loadPick();

/** Open/close the Pick for tonight dialog through the `?pick=1` search param. */
export function usePickDialog() {
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { pick?: number };
  const open = useCallback(() => void navigate({ to: ".", search: (prev: Record<string, unknown>) => ({ ...prev, pick: 1 }) } as never), [navigate]);
  const close = useCallback(
    () =>
      void navigate({
        to: ".",
        search: (prev: Record<string, unknown>) => {
          const { pick: _p, ...rest } = prev;
          return rest;
        },
      } as never),
    [navigate],
  );
  /** Close the dialog and open a game in the drawer in one step. */
  const openGame = useCallback(
    (id: number) =>
      void navigate({
        to: ".",
        search: (prev: Record<string, unknown>) => {
          const { pick: _p, ...rest } = prev;
          return { ...rest, game: id };
        },
      } as never),
    [navigate],
  );
  return { isOpen: search.pick === 1, open, close, openGame };
}

/** Mount once (Shell, or a page): shows the dialog whenever `?pick=1` is set. */
export function PickRoute() {
  const p = usePickDialog();
  if (!p.isOpen) return null;
  return (
    <Suspense fallback={null}>
      <PickDialog onClose={p.close} onOpenGame={p.openGame} />
    </Suspense>
  );
}

export function PickButton({ primary }: { primary?: boolean }) {
  const p = usePickDialog();
  return (
    <button type="button" className={`btn${primary ? " primary" : ""} pick-btn`} onClick={p.open} onPointerEnter={preloadPick} onFocus={preloadPick}>
      <Icon icon={PickIcon} small /> Pick for tonight
    </button>
  );
}

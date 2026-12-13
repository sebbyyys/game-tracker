import { useNavigate, useSearch } from "@tanstack/react-router";
import { Dices } from "lucide-react";
import { useCallback } from "react";
import { Icon } from "../ui.tsx";
import { PickDialog } from "./PickDialog.tsx";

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
  return <PickDialog onClose={p.close} onOpenGame={p.openGame} />;
}

export function PickButton({ primary }: { primary?: boolean }) {
  const p = usePickDialog();
  return (
    <button type="button" className={`btn${primary ? " primary" : ""} pick-btn`} onClick={p.open}>
      <Icon icon={Dices} /> Pick for tonight
    </button>
  );
}

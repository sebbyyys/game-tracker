import { Plus } from "lucide-react";
import { Icon } from "../ui.tsx";
import { openAddGame, type AddStatus } from "./store.ts";

/** The "Add game" button every section header uses: same label and icon, opening the same sheet with the status preset. */
export function AddGameButton({ status, primary = false }: { status: AddStatus; primary?: boolean }) {
  return (
    <button type="button" className={`btn${primary ? " primary" : ""}`} onClick={() => openAddGame({ status })}>
      <Icon icon={Plus} />
      Add game
    </button>
  );
}

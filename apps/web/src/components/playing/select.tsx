import { Check } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { Icon } from "../ui.tsx";

/** Select mode on Now playing: games are picked by game id, and a click on a game picks it instead of opening its editor. */
export interface PlaySelect {
  on: boolean;
  has: (gameId: number) => boolean;
  toggle: (gameId: number) => void;
}

export function usePlaySelect() {
  const [on, setOn] = useState(false);
  const [ids, setIds] = useState<ReadonlySet<number>>(new Set());
  const toggle = useCallback((id: number) => setIds((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; }), []);
  const has = useCallback((id: number) => ids.has(id), [ids]);
  const select = useMemo<PlaySelect>(() => ({ on, has, toggle }), [on, has, toggle]);
  return { select, ids, setOn, clear: () => { setIds(new Set()); setOn(false); } };
}

/** The tick in a game's corner while selecting. */
export function SelMark({ picked }: { picked: boolean }) {
  return (
    <span className="sel-mark" aria-hidden="true">
      {picked ? <Icon icon={Check} size={14} /> : null}
    </span>
  );
}

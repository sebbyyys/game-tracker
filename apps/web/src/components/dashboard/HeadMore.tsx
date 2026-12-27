import { useNavigate } from "@tanstack/react-router";
import { ChevronDown, RefreshCw, SlidersHorizontal, Sparkles } from "lucide-react";
import { useState } from "react";
import { useSteamReady, useSteamSyncAll, useSyncingAll } from "../../lib/steam-sync.ts";
import { Menu, MenuOpt } from "../Menu.tsx";
import { Icon } from "../ui.tsx";

/** On a phone the dashboard's quieter header actions, each with its name, behind one "More" button. */
export function HeadMore({ year, onEdit }: { year: number; onEdit?: () => void }) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const { ready } = useSteamReady();
  const busy = useSyncingAll();
  const sync = useSteamSyncAll();
  const run = (act: () => void) => () => {
    setOpen(false);
    act();
  };
  return (
    <>
      <button ref={setAnchor} type="button" className="btn ghost" aria-label="More dashboard actions" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span>More</span>
        <Icon icon={ChevronDown} small />
      </button>
      <Menu anchor={anchor} open={open} onClose={() => setOpen(false)} label="Dashboard actions" align="end">
        {ready ? <MenuOpt onSelect={run(() => void (busy ? undefined : sync()))}><Icon icon={RefreshCw} small /> {busy ? "Syncing…" : "Sync Steam"}</MenuOpt> : null}
        <MenuOpt onSelect={run(() => void navigate({ to: "/wrapped" }))}><Icon icon={Sparkles} small /> {year} in games</MenuOpt>
        {onEdit ? <MenuOpt onSelect={run(onEdit)}><Icon icon={SlidersHorizontal} small /> Edit dashboard</MenuOpt> : null}
      </Menu>
    </>
  );
}

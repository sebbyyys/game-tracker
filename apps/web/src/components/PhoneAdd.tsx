import { useNavigate, useSearch } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useState } from "react";
import { actions, addedText, useRunAction } from "../lib/actions.ts";
import { useDurationField } from "../lib/duration-field.ts";
import { usePlaying } from "../lib/queries.ts";
import type { RootSearch } from "../router.tsx";
import { openAddGame } from "./editor/store.ts";
import { Dialog } from "./Dialog.tsx";
import { DurationField } from "./DurationField.tsx";
import { GameArt } from "./GameArt.tsx";
import { Menu } from "./Menu.tsx";
import { Icon } from "./ui.tsx";
import { PlayingIcon, TimeIcon } from "./icons/OwnIcon.tsx";
import "../styles/phone-add.css";

/** The phone bottom bar's "+" button: a small menu with Add game and Log time. Rendered inside the tab bar. */
export function PhoneAdd() {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [menu, setMenu] = useState(false);
  const [dialog, setDialog] = useState<"time" | null>(null);
  return (
    <>
      <button ref={setAnchor} type="button" className="tb tb-add" aria-label="Add" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
        <Icon icon={Plus} />
        Add
      </button>
      <Menu anchor={anchor} open={menu} onClose={() => setMenu(false)} label="Add" align="start">
        <button type="button" className="opt" role="menuitem" onClick={() => (setMenu(false), openAddGame())}>
          <Icon icon={PlayingIcon} />
          Add game
        </button>
        <button type="button" className="opt" role="menuitem" onClick={() => (setMenu(false), setDialog("time"))}>
          <Icon icon={TimeIcon} />
          Log time
        </button>
      </Menu>
      {dialog === "time" ? <LogTimeDialog onClose={() => setDialog(null)} /> : null}
    </>
  );
}

/** `?do=log` (the app icon's "Log time" shortcut) opens the same sheet; closing it drops the parameter. */
export function LogLaunch() {
  const search = useSearch({ strict: false }) as RootSearch;
  const navigate = useNavigate();
  if (search.do !== "log") return null;
  const drop = ({ do: _do, ...rest }: Record<string, unknown>) => rest;
  return <LogTimeDialog onClose={() => void navigate({ to: ".", replace: true, search: drop } as never)} />;
}

/** Pick a game you are playing, then type how long. */
function LogTimeDialog({ onClose }: { onClose: () => void }) {
  const playing = usePlaying();
  const items = playing.data?.rows ?? [];
  const [pickedId, setPickedId] = useState<number | null>(null);
  const picked = items.find((i) => i.row.playthroughId === pickedId) ?? (items.length === 1 ? items[0] : undefined);
  const custom = useDurationField(null);
  const { run, busy } = useRunAction();

  const log = async (minutes: number) => {
    if (!picked) return;
    const r = await run(() => actions.addSession(picked.row.playthroughId, minutes), addedText(minutes, picked.game.title));
    if (r) onClose();
  };
  const customOk = custom.minutes != null && custom.minutes > 0;

  return (
    <Dialog
      open
      onClose={onClose}
      title="Log time"
      sub={picked ? `Add time to ${picked.game.title}.` : "Pick the game you played."}
      width={460}
      onSubmit={() => void (customOk && log(custom.minutes!))}
      footer={
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
      }
    >
      {playing.isPending ? (
        <p className="pa-note">Loading your games.</p>
      ) : items.length === 0 ? (
        <p className="pa-note">Nothing is in now playing yet. Start a game from your backlog first.</p>
      ) : !picked ? (
        <ul className="pa-list" aria-label="Games you are playing">
          {items.map((i) => (
            <li key={i.row.playthroughId}>
              <button type="button" onClick={() => setPickedId(i.row.playthroughId)}>
                <GameArt game={i.game} w={64} />
                <span className="pa-t">{i.game.title}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="pa-time">
          {items.length > 1 ? (
            <button type="button" className="btn ghost pa-change" onClick={() => setPickedId(null)}>
              Choose a different game
            </button>
          ) : null}
          <DurationField label="How long" field={custom} placeholder="e.g. 1h 30m" autoFocus />
          <button className="btn primary" disabled={busy || !customOk}>
            Add time
          </button>
        </div>
      )}
    </Dialog>
  );
}

import { Gamepad2, Plus, Timer } from "lucide-react";
import { useState } from "react";
import { actions, addedText, useRunAction } from "../lib/actions.ts";
import { useDurationField } from "../lib/duration-field.ts";
import { lookOf } from "../lib/looks.ts";
import { usePlaying } from "../lib/queries.ts";
import { useStyle } from "../lib/theme.ts";
import { openAddGame } from "./editor/store.ts";
import { Dialog } from "./Dialog.tsx";
import { DurationField } from "./DurationField.tsx";
import { GameArt } from "./GameArt.tsx";
import { Menu } from "./Menu.tsx";
import { Icon } from "./ui.tsx";
import "../styles/phone-add.css";

const PRESETS = [
  { label: "30m", minutes: 30 },
  { label: "1h", minutes: 60 },
  { label: "2h", minutes: 120 },
];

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
          <Icon icon={Gamepad2} />
          Add game
        </button>
        <button type="button" className="opt" role="menuitem" onClick={() => (setMenu(false), setDialog("time"))}>
          <Icon icon={Timer} />
          Log time
        </button>
      </Menu>
      {dialog === "time" ? <LogTimeDialog onClose={() => setDialog(null)} /> : null}
    </>
  );
}

/** Pick a game you are playing, then add time with a chip or a typed duration (typed only in looks without quick-add). */
function LogTimeDialog({ onClose }: { onClose: () => void }) {
  const playing = usePlaying();
  const items = playing.data?.rows ?? [];
  const [pickedId, setPickedId] = useState<number | null>(null);
  const picked = items.find((i) => i.row.playthroughId === pickedId) ?? (items.length === 1 ? items[0] : undefined);
  const custom = useDurationField(null);
  const { quickAdd } = lookOf(useStyle());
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
          {quickAdd ? (
            <div className="pa-chips" role="group" aria-label={`Add time to ${picked.game.title}`}>
              {PRESETS.map((p) => (
                <button key={p.label} type="button" className="btn" disabled={busy} onClick={() => void log(p.minutes)}>
                  +{p.label}
                </button>
              ))}
            </div>
          ) : null}
          <DurationField label={quickAdd ? "Or type a time" : "How long"} field={custom} placeholder="e.g. 1h 30m" autoFocus={!quickAdd} />
          <button className="btn primary" disabled={busy || !customOk}>
            Add time
          </button>
        </div>
      )}
    </Dialog>
  );
}

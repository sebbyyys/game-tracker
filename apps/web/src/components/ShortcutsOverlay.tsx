import { Fragment } from "react";
import { Dialog } from "./Dialog.tsx";
import { Kbd } from "./ui.tsx";
import { lookOf } from "../lib/looks.ts";
import { useStyle } from "../lib/theme.ts";
import "../styles/shortcuts.css";

interface Shortcut {
  keys: string[][]; // alternatives; each is a chord shown as separate keys
  what: string;
}

const MOD = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";

/** Every key handler in the app, grouped by where it works. Keep it in step with the handlers (Shell, DataTable, GameDrawer, palette, Now playing, Pick, Achievements). */
const GROUPS: { title: string; items: Shortcut[]; /** Only in looks with the game switcher. */ switcher?: boolean }[] = [
  {
    title: "Anywhere",
    items: [
      { keys: [[MOD, "K"], ["/"]], what: "Search games, sections and commands" },
      { keys: [["["]], what: "Collapse or expand the sidebar" },
      { keys: [["n"]], what: "Add a game" },
      { keys: [["l"]], what: "Log time for the pinned game, or the one you played last" },
      { keys: [["t"]], what: "Start the timer for that game, or stop the running one" },
      { keys: [["g", "d"]], what: "Go to the Dashboard" },
      { keys: [["g", "p"]], what: "Go to Now playing" },
      { keys: [["g", "b"]], what: "Go to the Backlog" },
      { keys: [["g", "w"]], what: "Go to the Wishlist" },
      { keys: [["g", "c"]], what: "Go to Completed" },
      { keys: [["g", "a"]], what: "Go to Achievements" },
      { keys: [["g", "s"]], what: "Go to Settings" },
      { keys: [["?"]], what: "Show this list" },
      { keys: [["Esc"]], what: "Close the open game, dialog or menu" },
    ],
  },
  {
    title: "Dashboard",
    switcher: true,
    items: [{ keys: [["1"], ["2"], ["3"], ["4"], ["5"]], what: "Switch to that game on the go" }],
  },
  {
    title: "Search",
    items: [
      { keys: [["↑"], ["↓"]], what: "Move through the results" },
      { keys: [["Enter"]], what: "Open the highlighted result" },
      { keys: [["45m"]], what: "Log time to a game you are playing: type a time, or a name and a time" },
    ],
  },
  {
    title: "Tables and lists",
    items: [
      { keys: [["↑"], ["k"]], what: "Previous row" },
      { keys: [["↓"], ["j"]], what: "Next row" },
      { keys: [["Home"], ["End"]], what: "First or last row" },
      { keys: [["Space"], ["x"]], what: "Select or unselect the row" },
      { keys: [["Enter"]], what: "Open the row's game" },
      { keys: [["Esc"]], what: "Clear the selection, then the highlighted row" },
    ],
  },
  {
    title: "Now playing",
    items: [
      { keys: [["↑"], ["↓"]], what: "Move between games" },
      { keys: [["Enter"]], what: "Show a game at the top of the list; in two panes and cards, open it to edit" },
      { keys: [["←"], ["→"]], what: "Previous or next game, with the top card in focus" },
      { keys: [["Esc"]], what: "Close the editor" },
    ],
  },
  {
    title: "Pick for tonight",
    items: [{ keys: [["Space"], ["Enter"]], what: "Skip the spin and show the result" }],
  },
  {
    title: "Achievements",
    items: [
      { keys: [["↑"], ["↓"]], what: "Move a game's group while its handle has focus" },
      { keys: [["Home"], ["End"]], what: "Send it to the top or bottom" },
      { keys: [["Esc"]], what: "Cancel a drag" },
    ],
  },
];

/** The "?" overlay: all the keyboard shortcuts. Opens from Shell on "?" and from the command palette. */
export function ShortcutsOverlay({ open, onClose }: { open: boolean; onClose: () => void }) {
  const switcher = lookOf(useStyle()).switcher;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Keyboard shortcuts"
      sub="Single keys work when you are not typing in a field."
      width={680}
      footer={
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
      }
    >
      <div className="kb">
        {GROUPS.filter((g) => switcher || !g.switcher).map((g) => (
          <section key={g.title} aria-labelledby={`kb-${g.title}`}>
            <h3 id={`kb-${g.title}`}>{g.title}</h3>
            <dl>
              {g.items.map((s) => (
                <Fragment key={s.what}>
                  <dt>
                    {s.keys.map((chord, i) => (
                      <Fragment key={chord.join("+")}>
                        {i > 0 ? <span className="or">or</span> : null}
                        <span className="chord">
                          {chord.map((k) => (
                            <Kbd key={k}>{k}</Kbd>
                          ))}
                        </span>
                      </Fragment>
                    ))}
                  </dt>
                  <dd>{s.what}</dd>
                </Fragment>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}

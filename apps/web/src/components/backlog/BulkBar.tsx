import { X } from "lucide-react";
import { useState } from "react";
import { MenuButton, PriorityOptions, type Row } from "./cells.tsx";
import { priorityValue } from "./shared.tsx";
import { DeleteSelected } from "./DeleteSelected.tsx";
import { AddToListButton } from "../lists/AddToList.tsx";
import { BulkTags } from "../tags/BulkTags.tsx";
import { MenuOpt } from "../Menu.tsx";
import { Icon } from "../ui.tsx";
import { actions, useRunAction } from "../../lib/actions.ts";
import { useSettings } from "../../lib/queries.ts";
import { useSelectedGames } from "../../lib/selectedGames.ts";
import type { ViewGame } from "../../lib/types.ts";

/**
 * The bulk-edit bar: slides up from the bottom of the table while rows are selected. One selected game also offers "Start playing".
 * Mounted only with a selection, so it enters with @starting-style (see backlog.css).
 */
export function BulkBar({ selected, onClear, onStart }: { selected: Row[]; onClear: () => void; onStart: (g: ViewGame) => void }) {
  const { run } = useRunAction();
  const ids = selected.map((r) => r.game.id);
  useSelectedGames(ids);
  const n = `${ids.length} ${ids.length === 1 ? "game" : "games"}`;
  const bulk = (patch: Record<string, unknown>, what: string) => run(() => actions.bulkUpdate(ids, patch), `${what} for ${n}.`);
  const one = selected.length === 1 ? selected[0]!.game : null;

  return (
    <div className="bbar" role="region" aria-label="Edit selected rows">
      <div className="bbar-head">
        <span className="count" aria-live="polite">
          <i aria-hidden="true" />
          {selected.length} selected
        </span>
        <button type="button" className="btn ghost bbar-clear" onClick={onClear}>
          <Icon icon={X} />
          Clear
        </button>
      </div>
      <div className="bbar-acts">
        <MenuButton label="Set priority" menuLabel="Set priority">
          {(close) => (
            <>
              <div className="mh">Priority for {n}</div>
              <PriorityOptions
                onPick={(v) => {
                  close();
                  void bulk({ priority: priorityValue(v) }, `Priority set to ${v.toLowerCase()}`);
                }}
              />
            </>
          )}
        </MenuButton>
        <PlatformMenu n={n} onPick={(p) => void bulk({ platform: p }, `Platform set to ${p}`)} />
        <MenuButton label="Owned" menuLabel="Owned or wishlist">
          {(close) => (
            <>
              <div className="mh">Mark {ids.length} as</div>
              {(["Owned", "Wishlist"] as const).map((v) => (
                <MenuOpt
                  key={v}
                  onSelect={() => {
                    close();
                    void bulk({ owned: v === "Owned" }, `Marked ${v.toLowerCase()}`);
                  }}
                >
                  {v}
                </MenuOpt>
              ))}
            </>
          )}
        </MenuButton>
        <MenuButton label="Ongoing" menuLabel="Ongoing or not">
          {(close) => (
            <>
              <div className="mh">Ongoing for {n}</div>
              <MenuOpt
                onSelect={() => {
                  close();
                  void bulk({ ongoing: true }, "Marked ongoing");
                }}
              >
                Mark ongoing
              </MenuOpt>
              <MenuOpt
                onSelect={() => {
                  close();
                  void bulk({ ongoing: false }, "Marked not ongoing");
                }}
              >
                Not ongoing
              </MenuOpt>
            </>
          )}
        </MenuButton>
        <BulkTags games={selected.map((r) => r.game)} />
        <AddToListButton games={selected.map((r) => r.game)} />
        <DeleteSelected games={selected.map((r) => ({ id: r.game.id, title: r.game.title }))} onDone={onClear} />
        {one ? (
          <button type="button" className="btn primary" onClick={() => onStart(one)}>
            Start playing
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** "Set platform": the platforms from Settings plus a free-text one. Shared by the Backlog and Completed selection bars. */
export function PlatformMenu({ n, onPick }: { n: string; onPick: (platform: string) => void }) {
  const settings = useSettings();
  const [platform, setPlatform] = useState("");
  return (
    <MenuButton label="Set platform" menuLabel="Set platform">
      {(close) => (
        <>
          <div className="mh">Platform for {n}</div>
          {(settings.data?.platforms ?? []).map((p) => (
            <MenuOpt
              key={p}
              onSelect={() => {
                close();
                onPick(p);
              }}
            >
              {p}
            </MenuOpt>
          ))}
          <form
            className="plat-free"
            onSubmit={(e) => {
              e.preventDefault();
              if (!platform.trim()) return;
              const p = platform.trim();
              close();
              setPlatform("");
              onPick(p);
            }}
          >
            <input className="inp" value={platform} onChange={(e) => setPlatform(e.target.value)} placeholder="Another platform" aria-label="Another platform" />
            <button className="btn" disabled={!platform.trim()}>
              Set
            </button>
          </form>
        </>
      )}
    </MenuButton>
  );
}

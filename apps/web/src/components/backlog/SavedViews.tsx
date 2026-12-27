import { Bookmark, Trash2 } from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";
import type { BacklogSavedView } from "@gt/core";
import { api, type Mutation } from "../../lib/api.ts";
import { keys, queryClient, useSettings } from "../../lib/queries.ts";
import type { Settings } from "../../lib/types.ts";
import { toast } from "../../lib/undo.ts";
import { Dialog } from "../Dialog.tsx";
import { Menu, MenuOpt } from "../Menu.tsx";
import { Icon } from "../ui.tsx";

/** Everything a saved Backlog view remembers. */
export type SavedView = BacklogSavedView;

/** What the table shows: a view without its name. */
export type ViewState = Omit<SavedView, "id" | "name">;

/** What is filtered (search, scope, ongoing, tags and column filters; not the sort order), to tell whether a view is still on. */
export function viewKey(v: ViewState): string {
  const filters = Object.entries(v.filters)
    .filter(([, values]) => values.length)
    .map(([id, values]) => [id, [...values].sort()] as const)
    .sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify([v.q, v.own, v.kind ?? "all", [...v.tags].sort(), filters]);
}

/** Starter views, offered until you save, rename or delete any; after that your own list is the list. */
export const PRESET_VIEWS: SavedView[] = [
  { id: "preset-short-owned", name: "Short and owned", q: "", own: "owned", tags: [], filters: { length: ["Short (under 10h)"] }, sort: { id: "main", desc: false } },
  { id: "preset-switch", name: "Switch only", q: "", own: "all", tags: [], filters: { platform: ["Nintendo Switch"] }, sort: null },
  { id: "preset-under-10h", name: "Under 10h", q: "", own: "all", tags: [], filters: { length: ["Short (under 10h)"] }, sort: { id: "main", desc: false } },
];

const LEGACY_KEY = "gt.backlog.views";

/** Views you saved before they moved into the settings (they lived in this browser). */
function legacy(): SavedView[] {
  try {
    const v = JSON.parse(localStorage.getItem(LEGACY_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as SavedView[]).filter((x) => x && typeof x.id === "string" && typeof x.name === "string") : [];
  } catch {
    return [];
  }
}

/** Saved views live in the settings (so every device sees them). Until the first save the starter views stand in. */
export function useSavedViews() {
  const settings = useSettings();
  const stored = settings.data?.backlog?.views;
  const views = useMemo(() => stored ?? [...PRESET_VIEWS, ...legacy()], [stored]);
  /** Saves the list; gives the activity entry to undo it with, or null if it didn't save. */
  const commit = useCallback(async (next: SavedView[]) => {
    const prev = queryClient.getQueryData<Settings>(keys.settings);
    if (prev) queryClient.setQueryData<Settings>(keys.settings, { ...prev, backlog: { ...prev.backlog, views: next } });
    try {
      const saved = await api<Mutation<Settings>>("/api/settings", { method: "PUT", json: { backlog: { views: next } } });
      try {
        // Kept through the first save: undoing that one goes back to "nothing saved", which still needs these.
        if (prev?.backlog.views) localStorage.removeItem(LEGACY_KEY);
      } catch {
        /* private mode */
      }
      return saved.activityId;
    } catch (e) {
      if (prev) queryClient.setQueryData(keys.settings, prev);
      toast((e as Error).message, { tone: "error" });
      return null;
    } finally {
      await queryClient.invalidateQueries({ queryKey: keys.settings });
    }
  }, []);
  return { views, commit };
}

/** One chip per saved view above the table: click to apply, click the one that is on to turn it off. Deleting is in the Views menu. */
export function SavedViewChips({ views, on, onToggle }: { views: SavedView[]; on: string | null; onToggle: (v: SavedView) => void }) {
  if (views.length === 0) return null;
  return (
    <div className="sv-chips" role="group" aria-label="Saved views">
      {views.map((v) => (
        <button key={v.id} type="button" className="sv-chip" aria-pressed={v.id === on} onClick={() => onToggle(v)}>
          {v.name}
        </button>
      ))}
    </div>
  );
}

/** Toolbar button: lists saved views for one-click apply, saves the current one, and manages (rename / delete) them. */
export function SavedViewsButton({
  views,
  commit,
  current,
  onApply,
}: {
  views: SavedView[];
  commit: (v: SavedView[]) => Promise<number | null>;
  current: () => ViewState;
  onApply: (v: SavedView) => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [dlg, setDlg] = useState<"save" | "manage" | null>(null);
  const [name, setName] = useState("");
  const close = () => setOpen(false);
  const save = () => {
    const n = name.trim();
    if (!n) return;
    const existing = views.find((v) => v.name.toLowerCase() === n.toLowerCase());
    const body = { ...current(), name: n };
    void commit(existing ? views.map((v) => (v === existing ? { ...v, ...body } : v)) : [...views, { ...body, id: `v${Date.now().toString(36)}` }]);
    toast(existing ? `View "${n}" updated.` : `View "${n}" saved.`);
    setDlg(null);
  };
  const remove = async (v: SavedView) => {
    // The list closes: a toast's Undo can't be pressed while a dialog is open.
    setDlg(null);
    const activityId = await commit(views.filter((x) => x.id !== v.id));
    if (activityId !== null) toast(`Deleted view "${v.name}".`, { activityId });
  };
  return (
    <>
      <button ref={ref} type="button" className="btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon icon={Bookmark} />
        Views{views.length ? ` (${views.length})` : ""}
      </button>
      <Menu anchor={ref.current} open={open} onClose={close} label="Saved views">
        {views.length ? <div className="mh">Saved views</div> : null}
        {views.map((v) => (
          <MenuOpt
            key={v.id}
            onSelect={() => {
              close();
              onApply(v);
            }}
          >
            {v.name}
          </MenuOpt>
        ))}
        <MenuOpt
          onSelect={() => {
            close();
            setName("");
            setDlg("save");
          }}
        >
          Save current view…
        </MenuOpt>
        {views.length ? (
          <MenuOpt
            onSelect={() => {
              close();
              setDlg("manage");
            }}
          >
            Rename or delete views…
          </MenuOpt>
        ) : null}
      </Menu>
      <Dialog
        open={dlg === "save"}
        onClose={() => setDlg(null)}
        title="Save current view"
        sub="Remembers the search, scope, ongoing filter, tags, filters and sort. Using an existing name replaces that view."
        onSubmit={save}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setDlg(null)}>
              Cancel
            </button>
            <button className="btn primary" disabled={!name.trim()}>
              Save view
            </button>
          </>
        }
      >
        <div className="field">
          <label className="lbl" htmlFor="sv-name">
            Name
          </label>
          <input id="sv-name" className="inp" value={name} onChange={(e) => setName(e.target.value)} placeholder="Short games to start" autoComplete="off" autoFocus />
        </div>
      </Dialog>
      <Dialog
        open={dlg === "manage"}
        onClose={() => setDlg(null)}
        title="Saved views"
        footer={
          <button type="button" className="btn primary" onClick={() => setDlg(null)}>
            Done
          </button>
        }
      >
        <div className="sv-list">
          {views.map((v) => (
            <div key={v.id} className="sv-row">
              <input className="inp" aria-label={`Name of view ${v.name}`} defaultValue={v.name} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== v.name && commit(views.map((x) => (x.id === v.id ? { ...x, name: e.target.value.trim() } : x)))} />
              <button type="button" className="ibtn2" aria-label={`Delete view ${v.name}`} onClick={() => void remove(v)}>
                <Icon icon={Trash2} />
              </button>
            </div>
          ))}
          {views.length === 0 ? <p className="muted">No saved views.</p> : null}
        </div>
      </Dialog>
    </>
  );
}

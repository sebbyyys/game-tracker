import { Bookmark, Trash2 } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { toast } from "../../lib/undo.ts";
import { Dialog } from "../Dialog.tsx";
import { Menu, MenuOpt } from "../Menu.tsx";
import { Icon } from "../ui.tsx";

/** Everything a saved Backlog view remembers. */
export interface SavedView {
  id: string;
  name: string;
  q: string;
  own: "all" | "owned" | "wishlist";
  /** All, finishable or ongoing games; older saved views have none (= all). */
  kind?: "all" | "finishable" | "ongoing";
  tags: string[];
  filters: Record<string, string[]>;
  sort: { id: string; desc: boolean } | null;
}

const KEY = "gt.backlog.views";

function load(): SavedView[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as SavedView[]).filter((x) => x && typeof x.id === "string" && typeof x.name === "string") : [];
  } catch {
    return [];
  }
}

/** Saved views live in this browser (localStorage): the settings schema has no place for them yet. */
export function useSavedViews() {
  const [views, setViews] = useState<SavedView[]>(load);
  const commit = useCallback((next: SavedView[]) => {
    setViews(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* private mode: views last for this visit */
    }
  }, []);
  return { views, commit };
}

/** Toolbar button: lists saved views for one-click apply, saves the current one, and manages (rename / delete) them. */
export function SavedViewsButton({
  views,
  commit,
  current,
  onApply,
}: {
  views: SavedView[];
  commit: (v: SavedView[]) => void;
  current: () => Omit<SavedView, "id" | "name">;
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
    commit(existing ? views.map((v) => (v === existing ? { ...v, ...body } : v)) : [...views, { ...body, id: `v${Date.now().toString(36)}` }]);
    toast(existing ? `View "${n}" updated.` : `View "${n}" saved.`);
    setDlg(null);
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
              <button type="button" className="ibtn2" aria-label={`Delete view ${v.name}`} onClick={() => commit(views.filter((x) => x.id !== v.id))}>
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

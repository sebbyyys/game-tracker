import { useQueryClient } from "@tanstack/react-query";
import { ImagePlus, RotateCcw } from "lucide-react";
import { useRef, useState } from "react";
import { autoIconFor } from "@gt/core";
import { api } from "../../lib/api.ts";
import { toast } from "../../lib/undo.ts";
import { Section, SRow } from "../settings/common.tsx";
import { Button } from "../ui.tsx";
import { PlatformIcon } from "./PlatformIcon.tsx";
import { setShowPlatformIcons, useShowPlatformIcons } from "./prefs.ts";
import { squareIcon } from "./squareIcon.ts";
import { platformsKey, usePlatforms, type PlatformItem } from "./usePlatforms.ts";

const iconStatus = (show: boolean, list: PlatformItem[] | undefined) => {
  const own = list?.filter((p) => p.iconUrl != null).length ?? 0;
  return !show ? "Off" : !list ? undefined : own ? `${own} of your own` : "Built-in";
};

/** Settings > Platform icons: every platform in use, with its icon, and a way to upload your own. */
export function PlatformIconsSection() {
  const show = useShowPlatformIcons();
  const q = usePlatforms();
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: platformsKey });
  return (
    <Section id="platform-icons" title="Platform icons" help="A small icon beside each platform name. Known platforms get one automatically; upload your own to replace it." fold={{ status: iconStatus(show, q.data) }}>
      <SRow title="Show platform icons" help="Turn this off to show names only. It applies to this browser.">
        <label className="check">
          <input type="checkbox" role="switch" checked={show} onChange={(e) => setShowPlatformIcons(e.target.checked)} />
          Show platform icons
        </label>
      </SRow>
      <p className="pic-spec">Your own icon: PNG, JPEG, WebP or SVG, square or close to it, at least 32 by 32 pixels and up to 2 MB. It is cropped to the centre and saved as a 128 by 128 PNG.</p>
      {q.isError ? (
        <p className="st-err" role="alert">{(q.error as Error).message}</p>
      ) : !q.data ? (
        <p className="muted">Loading…</p>
      ) : q.data.length === 0 ? (
        <p className="muted">No platforms yet. Set a platform on a game and it shows up here.</p>
      ) : (
        <ul className="pic-list" aria-label="Platform icons">
          {q.data.map((p) => (
            <PlatformRow key={p.key} p={p} onDone={refresh} />
          ))}
        </ul>
      )}
    </Section>
  );
}

function PlatformRow({ p, onDone }: { p: PlatformItem; onDone: () => Promise<void> }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const custom = p.iconUrl != null;
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
      await onDone();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };
  const upload = (file: File) =>
    run(async () => {
      const blob = await squareIcon(file);
      await api(`/api/platforms/icon`, { method: "PUT", query: { name: p.name }, body: (() => { const f = new FormData(); f.set("file", blob, "icon.png"); return f; })() });
      toast(`Set the icon for ${p.name}.`);
    });
  const remove = () =>
    run(async () => {
      await api(`/api/platforms/icon`, { method: "DELETE", query: { name: p.name } });
      toast(`${p.name} uses the automatic icon again.`);
    });
  return (
    <li>
      <span className="pic-ico"><PlatformIcon name={p.name} size={20} /></span>
      <div className="pic-name">
        <b>{p.name}</b>
        <small>{p.games === 0 ? "No games" : p.games === 1 ? "1 game" : `${p.games} games`}, {custom ? "your icon" : autoIconFor(p.name) ? "automatic icon" : "initials"}</small>
      </div>
      <div className="pic-acts">
        <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml,.svg" hidden aria-label={`Choose an icon for ${p.name}`} onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); }} />
        <Button icon={ImagePlus} disabled={busy} onClick={() => input.current?.click()}>{custom ? "Change" : "Upload"}</Button>
        {custom ? <Button icon={RotateCcw} disabled={busy} onClick={() => void remove()}>Use automatic</Button> : null}
      </div>
    </li>
  );
}

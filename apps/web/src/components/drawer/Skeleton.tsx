import { X } from "lucide-react";
import { usePhone } from "../../lib/use-media.ts";
import { Icon, Skel } from "../ui.tsx";

export function CloseBtn({ onClose }: { onClose: () => void }) {
  return (
    <button type="button" className="ibtn2 dw-close" aria-label="Close game details" onClick={onClose}>
      <Icon icon={X} />
    </button>
  );
}

/** Same boxes as the loaded drawer (hero, title, actions, tabs, rows), so nothing jumps when the content arrives. */
export function DrawerSkeleton({ titleId, onClose }: { titleId: string; onClose: () => void }) {
  const phone = usePhone();
  const actions = (
    <div className={phone ? "dw-actions dw-bar" : "dw-actions"}>
      <Skel w={132} h={phone ? 48 : 32} r={8} />
    </div>
  );
  return (
    <div className="dw-panel" aria-busy="true">
      <div className="dw-scroll">
        <div className="dw-hero dw-hero-sk">
          <div className="dw-hd">
            <h2 id={titleId} className="vh">
              Loading game
            </h2>
            <Skel w="62%" h={30} r={6} />
            <Skel w="38%" h={16} r={6} style={{ marginTop: 10 }} />
          </div>
        </div>
        {phone ? null : actions}
        <div className="dw-roof" aria-hidden="true" />
        <div className="dw-tabs-sk">
          <Skel w="70%" h={14} r={6} />
        </div>
        <div className="dw-pane">
          <Skel h={72} r={8} />
          <Skel h={160} r={8} style={{ marginTop: 16 }} />
        </div>
      </div>
      {phone ? actions : null}
      <CloseBtn onClose={onClose} />
    </div>
  );
}

import { ChevronLeft, ChevronRight, Star } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Dialog } from "../Dialog.tsx";
import { Button, Icon } from "../ui.tsx";
import { api, type Mutation } from "../../lib/api.ts";
import { shortDate } from "../../lib/dates.ts";
import type { Achievement } from "../../lib/types.ts";
import { AchIcon } from "./AchIcon.tsx";
import { AchDescription, RarityBar } from "./OneRow.tsx";
import { isUnlocked } from "./achOne.ts";
import { today } from "./AchievementDialog.tsx";
import { queryClient, undoActivity } from "../../lib/queries.ts";
import { toast } from "../../lib/undo.ts";
import { playCue } from "../../lib/sound/cue.ts";
import { AchievementsIcon } from "../icons/OwnIcon.tsx";

/**
 * Changes made in the single view. A modal dialog makes the rest of the page (the toast stack included) unclickable, so the
 * result and its Undo show inside the dialog instead of in a toast. Errors still toast.
 */
function useDetailAct() {
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<{ message: string; activityId: number } | null>(null);
  const act = useCallback(async (a: Pick<Achievement, "id">, json: object, message: string) => {
    setBusy(true);
    try {
      const m = await api<Mutation<Achievement>>(`/api/achievements/${a.id}`, { method: "PATCH", json });
      await queryClient.invalidateQueries({ queryKey: ["data"] });
      setLast({ message, activityId: m.activityId });
      if ("status" in json && json.status === "Unlocked") playCue({ unlocked: [m.result.rarityPct] });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusy(false);
    }
  }, []);
  const undoLast = useCallback(async () => {
    if (!last) return;
    setBusy(true);
    try {
      const { result } = await undoActivity(last.activityId);
      await queryClient.invalidateQueries({ queryKey: ["data"] });
      setLast({ message: result?.message ?? "Undone.", activityId: 0 });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusy(false);
    }
  }, [last]);
  const clear = useCallback(() => setLast(null), []);
  return { act, busy, last, undoLast, clear };
}

function Notes({ a, act, busy }: { a: Achievement; act: ReturnType<typeof useDetailAct>["act"]; busy: boolean }) {
  const [v, setV] = useState(a.notes ?? "");
  const save = () => {
    const next = v.trim() || null;
    if (next === (a.notes ?? null)) return;
    void act(a, { notes: next }, `Saved your note on ${a.name}.`);
  };
  return (
    <div className="field">
      <label htmlFor="ad-notes">Your notes</label>
      <textarea id="ad-notes" className="txa" rows={3} value={v} placeholder="Tips, where you got stuck, what's left" disabled={busy} onChange={(e) => setV(e.target.value)} onBlur={save} />
    </div>
  );
}

/**
 * The single-achievement view. `ids` is the filtered and sorted list as it was when the view opened, so Left and Right
 * keep walking it even when a change (a star, a manual unlock) would move the row out of the current filter.
 */
export function AchDetail({ items, ids, openId, onOpenId, onClose, gameTitle, showHidden, onOpenGame }: { items: Achievement[]; ids: number[]; openId: number | null; onOpenId: (id: number) => void; onClose: () => void; gameTitle: string; showHidden: boolean; onOpenGame: () => void }) {
  const tg = useDetailAct();
  const live = openId == null ? null : (items.find((x) => x.id === openId) ?? null);
  // Keep showing the last one while the dialog fades out.
  const kept = useRef<Achievement | null>(null);
  if (live) kept.current = live;
  const a = live ?? kept.current;
  const at = openId == null ? -1 : ids.indexOf(openId);
  const prev = at > 0 ? ids[at - 1] : undefined;
  const next = at >= 0 && at < ids.length - 1 ? ids[at + 1] : undefined;

  const { clear } = tg;
  useEffect(() => clear(), [openId, clear]);

  useEffect(() => {
    if (!live) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.key === "ArrowLeft" && prev != null) onOpenId(prev);
      else if (e.key === "ArrowRight" && next != null) onOpenId(next);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [live, prev, next, onOpenId]);

  const on = a ? isUnlocked(a) : false;
  return (
    <Dialog
      open={live != null}
      onClose={onClose}
      title={a?.name ?? "Achievement"}
      sub={a ? gameTitle : undefined}
      width={520}
      footer={
        <>
          <span className="ad-pos muted" aria-live="polite">{at >= 0 ? `${at + 1} of ${ids.length}` : ""}</span>
          <Button icon={ChevronLeft} disabled={prev == null} onClick={() => prev != null && onOpenId(prev)} aria-label="Previous achievement">Previous</Button>
          <Button disabled={next == null} onClick={() => next != null && onOpenId(next)} aria-label="Next achievement">
            Next
            <Icon icon={ChevronRight} />
          </Button>
        </>
      }
    >
      {a ? (
        <div className="ad" key={a.id} data-testid="ach-detail">
          <div className="ad-top">
            {a.hasIcon ? <AchIcon a={a} size={72} /> : <span className="ach-ph ad-ph" aria-hidden="true"><Icon icon={AchievementsIcon} /></span>}
            <div className="ad-facts">
              <p className={`ad-status ${on ? "on" : ""}`}>
                <b>{on ? "Unlocked" : "Locked"}</b>
                {on ? <span>{a.unlockedOn ? `on ${shortDate(a.unlockedOn, today())}` : "(no date)"}</span> : null}
              </p>
              <p className="muted ad-type">{a.type === "DLC" ? "DLC achievement" : "Base game achievement"}</p>
            </div>
            <button type="button" className="tg-star" disabled={tg.busy} aria-pressed={a.target} aria-label={`Go for ${a.name}`} title={a.target ? "Going for this. Click to stop." : "Go for this one"} onClick={() => void tg.act(a, { target: !a.target }, a.target ? `${a.name} is no longer a target.` : `Going for ${a.name}.`)}>
              <Icon icon={Star} />
            </button>
          </div>
          <AchDescription a={a} showHidden={showHidden} big />
          <RarityBar pct={a.rarityPct} className="ad-rar" />
          <Notes a={a} act={tg.act} busy={tg.busy} />
          {tg.last ? (
            <p className="ad-last" role="status" data-testid="ach-detail-msg">
              <span>{tg.last.message}</span>
              {tg.last.activityId ? <button type="button" className="rowlink" disabled={tg.busy} onClick={() => void tg.undoLast()}>Undo</button> : null}
            </p>
          ) : null}
          <div className="ad-acts">
            <button type="button" className="rowlink" onClick={onOpenGame}>{gameTitle}</button>
            {a.steamApiName == null ? (
              <Button disabled={tg.busy} onClick={() => void tg.act(a, { status: on ? "Locked" : "Unlocked", unlockedOn: on ? null : today() }, on ? `${a.name} locked again.` : `${a.name} unlocked.`)}>{on ? "Mark locked" : "Mark unlocked"}</Button>
            ) : (
              <span className="muted ad-steam">Steam decides what is unlocked</span>
            )}
          </div>
        </div>
      ) : null}
    </Dialog>
  );
}

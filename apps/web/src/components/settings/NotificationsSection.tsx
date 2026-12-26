import { useState } from "react";
import { api } from "../../lib/api.ts";
import { useChannels } from "../../lib/notifications.ts";
import type { Settings } from "../../lib/types.ts";
import { toast } from "../../lib/undo.ts";
import { useQueryClient } from "@tanstack/react-query";
import { Section, SectionLink, SRow, useSettingsSlice } from "./common.tsx";

/** Where price drop and release notifications go besides the bell, and whether key shop prices count for alerts. */
export function NotificationsSection({ s }: { s: Settings }) {
  const qc = useQueryClient();
  const channels = useChannels();
  const saved = s.prices.alertKeyshops ?? true;
  const [keyshops, setKeyshops] = useState(saved);
  const [prev, setPrev] = useState(saved);
  if (prev !== saved) {
    setPrev(saved);
    setKeyshops(saved);
  }
  const c = channels.data;
  const anyChannel = !!(c?.ntfy || c?.discord);
  const n = s.notify ?? { digestDay: 1, digestHour: 9 };
  const saved2 = { stale: n.stale ?? anyChannel, digest: n.digest ?? anyChannel, progress: n.progress ?? false, day: n.digestDay, hour: n.digestHour };
  const [stale, setStale] = useState(saved2.stale);
  const [digest, setDigest] = useState(saved2.digest);
  const [progress, setProgress] = useState(saved2.progress);
  const [day, setDay] = useState(saved2.day);
  const [hour, setHour] = useState(saved2.hour);
  const key = JSON.stringify(saved2);
  const [prevKey, setPrevKey] = useState(key);
  if (prevKey !== key) {
    setPrevKey(key);
    setStale(saved2.stale);
    setDigest(saved2.digest);
    setProgress(saved2.progress);
    setDay(saved2.day);
    setHour(saved2.hour);
  }
  const notifyDirty = stale !== saved2.stale || digest !== saved2.digest || progress !== saved2.progress || day !== saved2.day || hour !== saved2.hour;
  useSettingsSlice("notifications", {
    label: "Notifications",
    dirty: keyshops !== saved || notifyDirty,
    reset: () => {
      setKeyshops(saved);
      setStale(saved2.stale);
      setDigest(saved2.digest);
      setProgress(saved2.progress);
      setDay(saved2.day);
      setHour(saved2.hour);
    },
    patch: () => ({
      prices: { alertKeyshops: keyshops } as Settings["prices"],
      notify: { stale, digest, progress, digestDay: day, digestHour: hour },
    }),
  });

  const [digestBusy, setDigestBusy] = useState(false);
  const sendDigestNow = async () => {
    setDigestBusy(true);
    try {
      await api("/api/notifications/test-digest", { method: "POST" });
      toast("Digest sent to the bell" + (anyChannel ? " and your channels." : "."));
      await qc.invalidateQueries({ queryKey: ["notifications"] });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setDigestBusy(false);
    }
  };

  const [busy, setBusy] = useState(false);
  const sendTest = async () => {
    setBusy(true);
    try {
      const { result: r } = await api<{ result: { sent: string[]; failed: string[] } }>("/api/notifications/test", { method: "POST" });
      const names: Record<string, string> = { discord: "Discord", webhook: "your webhook" };
      const nice = (l: string[]) => l.map((n) => names[n] ?? n).join(" and ");
      toast(
        `Test sent to the bell${r.sent.length ? ` and ${nice(r.sent)}` : ""}.${r.failed.length ? ` Couldn't reach ${nice(r.failed)}: check the address in Integrations.` : r.sent.length === 0 ? " No phone or Discord channel is set up." : ""}`,
        r.failed.length ? { tone: "error" } : {},
      );
      await qc.invalidateQueries({ queryKey: ["notifications"] });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const status = (on: boolean | undefined) => (channels.isPending ? "Checking…" : on ? "On" : "Off");
  return (
    <Section id="notifications" title="Notifications" help="Price drops, release days, stale games and the weekly digest are always listed under the bell; these also send them to your phone or Discord.">
      <SRow title="Phone and Discord" help={<>Set these up under <SectionLink to="sources">Integrations</SectionLink>.</>}>
        <span className={c?.ntfy ? "wl-on" : "muted"}>ntfy: {status(c?.ntfy)}</span>
        <span className={c?.discord ? "wl-on" : "muted"}>Discord: {status(c?.discord)}</span>
        <span className={c?.webhook ? "wl-on" : "muted"}>Webhook: {status(c?.webhook)}</span>
      </SRow>
      <SRow title="Send a test" help="Sends a test notification to the bell and to each channel that is on.">
        <button type="button" className="btn" disabled={busy} onClick={() => void sendTest()}>
          {busy ? "Sending…" : "Send a test"}
        </button>
      </SRow>
      <SRow title="Discord posts" help="A message in your Discord channel when you start, finish, drop or shelve a game, or finish its story. It waits two minutes, so an Undo stops it. Only things from the last 7 days.">
        <label className="check">
          <input type="checkbox" role="switch" checked={progress} disabled={!c?.discord} onChange={(e) => setProgress(e.target.checked)} />
          Post starts and finishes to Discord
        </label>
        {c && !c.discord ? <span className="muted">Discord isn't set up.</span> : null}
      </SRow>
      <SRow title="Count key shops for price alerts" help="When on, a key shop price at or below your target can set off an alert too. Key shops sell activation keys, so check the seller.">
        <label className="check">
          <input type="checkbox" role="switch" checked={keyshops} onChange={(e) => setKeyshops(e.target.checked)} />
          Count key shops for price alerts
        </label>
      </SRow>
      <SRow title="Stale game nudges" help="A message like “Still playing Hades? Last played 12 days ago.” once a game in Now playing has had no session for the stale-after days set under Goals and pace. It isn't repeated until you play it again or twice that time passes.">
        <label className="check">
          <input type="checkbox" role="switch" checked={stale} onChange={(e) => setStale(e.target.checked)} />
          Nudge me about stale games
        </label>
      </SRow>
      <SRow title="Weekly digest" help="Hours this week against last, your top game, sessions, achievements, finished games, wishlist deals and stale games. Sent once, on the day and hour below, in the server's time zone.">
        <label className="check" style={{ whiteSpace: "nowrap" }}>
          <input type="checkbox" role="switch" checked={digest} onChange={(e) => setDigest(e.target.checked)} />
          Send a weekly digest
        </label>
        <select aria-label="Digest day" value={day} disabled={!digest} onChange={(e) => setDay(Number(e.target.value))}>
          {DAYS.map((d, i) => (
            <option key={d} value={i + 1}>{d}</option>
          ))}
        </select>
        <select aria-label="Digest hour" value={hour} disabled={!digest} onChange={(e) => setHour(Number(e.target.value))}>
          {Array.from({ length: 24 }, (_, h) => (
            <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>
          ))}
        </select>
      </SRow>
      <SRow title="Send a test digest now" help="Sends this week's digest so far to the bell and to each channel that is on.">
        <button type="button" className="btn" disabled={digestBusy} onClick={() => void sendDigestNow()}>
          {digestBusy ? "Sending…" : "Send a test digest now"}
        </button>
      </SRow>
    </Section>
  );
}

export const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

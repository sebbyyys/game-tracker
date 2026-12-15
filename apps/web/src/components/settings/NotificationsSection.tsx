import { useState } from "react";
import { api } from "../../lib/api.ts";
import { useChannels } from "../../lib/notifications.ts";
import type { Settings } from "../../lib/types.ts";
import { toast } from "../../lib/undo.ts";
import { useQueryClient } from "@tanstack/react-query";
import { Section, SRow, useSettingsSlice } from "./common.tsx";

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
  useSettingsSlice("notifications", {
    label: "Notifications",
    dirty: keyshops !== saved,
    reset: () => setKeyshops(saved),
    patch: () => ({ prices: { alertKeyshops: keyshops } as Settings["prices"] }),
  });

  const [busy, setBusy] = useState(false);
  const sendTest = async () => {
    setBusy(true);
    try {
      const { result: r } = await api<{ result: { sent: string[]; failed: string[] } }>("/api/notifications/test", { method: "POST" });
      const nice = (l: string[]) => l.map((n) => (n === "discord" ? "Discord" : n)).join(" and ");
      toast(
        `Test sent to the bell${r.sent.length ? ` and ${nice(r.sent)}` : ""}.${r.failed.length ? ` Couldn't reach ${nice(r.failed)}: check the address in .env.` : r.sent.length === 0 ? " No phone or Discord channel is set up." : ""}`,
        r.failed.length ? { tone: "error" } : {},
      );
      await qc.invalidateQueries({ queryKey: ["notifications"] });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const c = channels.data;
  const status = (on: boolean | undefined) => (channels.isPending ? "Checking…" : on ? "On" : "Off");
  return (
    <Section id="notifications" title="Notifications" help="Price drops and release days are always listed under the bell; these also send them to your phone or Discord.">
      <SRow
        title="ntfy"
        help={c?.ntfy ? "Notifications are sent to your ntfy topic." : "Add NTFY_URL (your topic address, and NTFY_TOKEN if it needs one) to the server's .env, then restart the server."}
      >
        <span className={c?.ntfy ? "wl-on" : "muted"}>{status(c?.ntfy)}</span>
      </SRow>
      <SRow title="Discord" help={c?.discord ? "Notifications are sent to your Discord webhook." : "Add DISCORD_WEBHOOK_URL to the server's .env, then restart the server."}>
        <span className={c?.discord ? "wl-on" : "muted"}>{status(c?.discord)}</span>
      </SRow>
      <SRow title="Send a test" help="Sends a test notification to the bell and to each channel that is on.">
        <button type="button" className="btn" disabled={busy} onClick={() => void sendTest()}>
          {busy ? "Sending…" : "Send a test"}
        </button>
      </SRow>
      <SRow title="Count key shops for price alerts" help="When on, a key shop price at or below your target can set off an alert too. Key shops sell activation keys, so check the seller.">
        <label className="check">
          <input type="checkbox" role="switch" checked={keyshops} onChange={(e) => setKeyshops(e.target.checked)} />
          Count key shops for price alerts
        </label>
      </SRow>
    </Section>
  );
}

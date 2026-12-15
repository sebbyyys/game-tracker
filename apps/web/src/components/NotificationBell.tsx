import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { Bell } from "lucide-react";
import { useState } from "react";
import { api } from "../lib/api.ts";
import { notificationKeys, useAllNotifications, useUnreadNotifications, type AppNotification } from "../lib/notifications.ts";
import { toast } from "../lib/undo.ts";
import { Menu } from "./Menu.tsx";
import { Icon } from "./ui.tsx";
import { relativeTime } from "./wishlist/price.ts";
import "../styles/notifications.css";

/**
 * The bell: unread count on the button, and a panel with the inbox. `variant` only changes the button (sidebar row or phone header icon).
 * Renders nothing when the server has no notifications (older server answers 404).
 */
export function NotificationBell({ variant }: { variant: "side" | "top" }) {
  const unread = useUnreadNotifications();
  const all = useAllNotifications();
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  if (unread.data === null) return null;
  const count = unread.data?.unread ?? 0;
  const label = count > 0 ? `Notifications, ${count} unread` : "Notifications";
  const badge = count > 0 ? <span className="nt-badge" aria-hidden="true">{count > 99 ? "99+" : count}</span> : null;
  return (
    <>
      {variant === "side" ? (
        <button ref={setAnchor} type="button" className="nv nt-btn" aria-label={label} aria-haspopup="menu" aria-expanded={open} title={label} onClick={() => setOpen((o) => !o)}>
          <Icon icon={Bell} />
          <span className="lb">Notifications</span>
          {badge}
          {count > 0 ? <span className="nt-dot" aria-hidden="true" /> : null}
        </button>
      ) : (
        <button ref={setAnchor} type="button" className="ibtn nt-btn" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <Icon icon={Bell} />
          {count > 0 ? <span className="nt-badge top" aria-hidden="true">{count > 99 ? "99+" : count}</span> : null}
        </button>
      )}
      {/* The menu measures itself once when it opens, so a new key (list loaded, or its length changed) makes it measure again. */}
      <Menu anchor={anchor} open={open} onClose={() => setOpen(false)} label="Notifications" align={variant === "side" ? "start" : "end"}>
        <Panel onClose={() => setOpen(false)} />
      </Menu>
    </>
  );
}

function Panel({ onClose }: { onClose: () => void }) {
  const all = useAllNotifications();
  const qc = useQueryClient();
  const router = useRouter();
  const items = all.data?.items ?? [];
  const unread = items.filter((n) => !n.readAt).length;
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ["notifications"] })]);

  const openOne = async (n: AppNotification) => {
    onClose();
    if (!n.readAt) {
      try {
        await api(`/api/notifications/${n.id}/read`, { method: "POST" });
        await refresh();
      } catch {
        /* reading it is still worth following the link */
      }
    }
    if (n.url?.startsWith("/") && !n.url.startsWith("//")) router.history.push(n.url);
    else if (n.url?.startsWith("https://")) window.open(n.url, "_blank", "noopener,noreferrer");
  };
  const readAll = async () => {
    try {
      await api("/api/notifications/read-all", { method: "POST" });
      await refresh();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    }
  };

  return (
    <div className="nt-panel">
      <div className="nt-head">
        <h2>Notifications</h2>
        <button type="button" className="btn ghost opt-keep" disabled={unread === 0} onClick={() => void readAll()}>
          Mark all as read
        </button>
      </div>
      {all.isPending ? (
        <p className="nt-empty">Loading…</p>
      ) : items.length === 0 ? (
        <p className="nt-empty">Nothing yet. Price drops and release days show up here.</p>
      ) : (
        <ul className="nt-list">
          {items.map((n) => (
            <li key={n.id}>
              <button type="button" className={`opt nt-row${n.readAt ? "" : " unread"}`} onClick={() => void openOne(n)}>
                <span className="nt-t">
                  {!n.readAt ? <span className="nt-pip" aria-label="Unread" role="img" /> : null}
                  {n.title}
                </span>
                <span className="nt-b">{n.body}</span>
                <time className="nt-w" dateTime={n.createdAt}>
                  {relativeTime(n.createdAt)}
                </time>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

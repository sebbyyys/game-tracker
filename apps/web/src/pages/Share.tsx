import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

/** The first web address inside shared text (Android often puts the link in `text`, after a message). */
export function firstUrl(text: string): string | null {
  const m = /https?:\/\/[^\s<>"']+/i.exec(text);
  return m ? m[0].replace(/[).,;!?]+$/, "") : null;
}

/** What to search for: a shared link if there is one (url, then text), else the shared title or text. */
export function sharedQuery(p: URLSearchParams): string {
  const url = p.get("url")?.trim() ?? "";
  const text = p.get("text")?.trim() ?? "";
  const title = p.get("title")?.trim() ?? "";
  const link = firstUrl(url) ?? firstUrl(text) ?? firstUrl(title);
  return (link ?? (title || text || url)).slice(0, 2000);
}

/**
 * Target of the PWA share sheet (manifest share_target, GET): share a game's page from a phone and Add game opens on the
 * Backlog with the link already looked up. Nothing is saved until you press Add game.
 */
export function SharePage() {
  const navigate = useNavigate();
  useEffect(() => {
    const q = sharedQuery(new URLSearchParams(window.location.search));
    void navigate({ to: "/backlog", replace: true, search: (q ? { add: 1, addq: q } : { add: 1 }) as never });
  }, [navigate]);
  return <p className="gp-hint">Opening Add game…</p>;
}

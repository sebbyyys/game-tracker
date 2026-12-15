import { BASE } from "../../lib/api.ts";
import type { Achievement } from "../../lib/types.ts";

/** Steam's icon for an achievement, served by this app (never Steam directly): colour when unlocked, gray when locked. Null when there is none. */
export function AchIcon({ a }: { a: Pick<Achievement, "id" | "hasIcon" | "status"> }) {
  if (!a.hasIcon) return null;
  const src = `${BASE}/api/achievements/${a.id}/icon${a.status === "Unlocked" ? "" : "?gray=1"}`;
  return <img className="ach-ico" src={src} alt="" width={36} height={36} loading="lazy" decoding="async" draggable={false} />;
}

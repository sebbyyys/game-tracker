import { achIconUrl } from "../../lib/art.ts";
import type { Achievement } from "../../lib/types.ts";

/** Steam's icon for an achievement, served by this app (never Steam directly): colour when unlocked, gray when locked. Null when there is none. */
export function AchIcon({ a, size = 36 }: { a: Pick<Achievement, "id" | "name" | "hasIcon" | "status">; size?: number }) {
  if (!a.hasIcon) return null;
  return <img className="ach-ico" src={achIconUrl(a)} alt="" width={size} height={size} style={size === 36 ? undefined : { width: size, height: size }} loading="lazy" decoding="async" draggable={false} />;
}

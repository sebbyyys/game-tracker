import type { CSSProperties } from "react";
import { initials, titleHue } from "../lib/art.ts";
import type { SessionUser } from "../lib/types.ts";

/** A round picture of the person, or their initials on a colour that stays the same for the same name. */
export function Avatar({ user, size = 28, className = "" }: { user: Pick<SessionUser, "displayName" | "avatarUrl">; size?: number; className?: string }) {
  const hue = titleHue(user.displayName);
  const style = { "--av": `${size}px`, "--h": `var(--h-${hue})` } as CSSProperties;
  return (
    <span className={`avatar ${className}`.trim()} style={style} data-hue={hue} aria-hidden="true">
      {user.avatarUrl ? <img src={user.avatarUrl} alt="" width={size} height={size} /> : <span>{initials(user.displayName)}</span>}
    </span>
  );
}

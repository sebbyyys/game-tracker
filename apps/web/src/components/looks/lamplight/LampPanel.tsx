/**
 * Everything the dashboard draws only in Lamplight, loaded on demand so the other looks don't pay for it.
 * pages/Dashboard.tsx asks for a piece by id.
 */
import type { Dashboard } from "../../../lib/types.ts";
import { Finished, GoalZones, LatestSessions, Picks, TimePlayed } from "./Panels.tsx";
import { Stage } from "./Stage.tsx";
import { Tonight } from "./Switch.tsx";
import "./dashboard.css";

export type LampId = "switch" | "hero" | "zones" | "sessions" | "latest" | "picks" | "recent";

export default function LampPanel({ id, today, merged = false, staged = false, weekBelow = false, inStats = false, stats }: { id: LampId; today: string; merged?: boolean; staged?: boolean; weekBelow?: boolean; inStats?: boolean; stats?: Dashboard }) {
  switch (id) {
    case "switch": return <Tonight today={today} />;
    case "hero": return <Stage today={today} merged={merged} staged={staged} weekBelow={weekBelow} />;
    case "zones": return stats ? <GoalZones stats={stats} /> : null;
    case "sessions": return <TimePlayed today={today} inStats={inStats} />;
    case "latest": return <LatestSessions today={today} />;
    case "picks": return <Picks today={today} />;
    case "recent": return <Finished />;
  }
}

import { shortDate } from "../../lib/dates.ts";
import { lookOf } from "../../lib/looks.ts";
import { useChannels } from "../../lib/notifications.ts";
import { useAuthStatus, useProfile, useSteamConfigured } from "../../lib/queries.ts";
import { useEnrichSources } from "../../lib/sources.ts";
import { useStyle, useTheme } from "../../lib/theme.ts";
import { useTimeOverview } from "../../lib/time.ts";
import type { Settings } from "../../lib/types.ts";
import { useBackups } from "./DataSections.tsx";
import { DAYS } from "./NotificationsSection.tsx";
import type { TopicId } from "./topics.ts";

const isoDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** The line under each topic's name. Only from what the sections load anyway; a topic has none until that has arrived. */
export function useTopicStatus(s: Settings | undefined): Partial<Record<TopicId, string>> {
  const style = useStyle();
  const theme = useTheme();
  const steam = useSteamConfigured().data;
  const time = useTimeOverview().data;
  const sources = useEnrichSources().data;
  const channels = useChannels();
  const backups = useBackups().data?.items;
  const profile = useProfile().data;
  const password = useAuthStatus().data?.authMode === "password";
  const out: Partial<Record<TopicId, string>> = { looks: `${lookOf(style).label}, ${theme}` };
  if (s) {
    out.playing = `Goal ${plural(s.yearlyGoal, "game")}, ${s.hoursPerWeek}h a week`;
    out.library = s.defaultPlatform ? `${s.defaultPlatform} for new games` : plural(s.platforms.length, "platform");
  }
  if (steam) out.steam = [steam.configured ? "Steam on" : "Steam not set up", ...(time?.sources ?? []).filter((x) => x.enabled).map((x) => `${x.name} on`)].join(", ");
  if (sources && !channels.isPending) {
    const { enrich, ...services } = sources;
    const on = [...Object.values(services), channels.data?.ntfy, channels.data?.discord, channels.data?.webhook].filter(Boolean).length;
    out.lookups = enrich ? `${plural(on, "service")} on` : "Lookups are off";
  }
  if (s && !channels.isPending) {
    const c = channels.data;
    const on = [c?.ntfy ? "Phone" : null, c?.discord ? "Discord" : null].filter(Boolean).join(" and ");
    const digest = s.notify?.digest ?? !!on;
    out.notifications = `${on ? `${on} on` : "Bell only"}, ${digest ? `digest ${DAYS[s.notify.digestDay - 1]} ${String(s.notify.digestHour).padStart(2, "0")}:00` : "digest off"}`;
  }
  if (backups) {
    const last = backups[0]?.date;
    const today = isoDay(new Date());
    out.backup = !last ? "No daily backup yet" : `Last backup ${last === today ? "today" : last === isoDay(new Date(Date.now() - 86_400_000)) ? "yesterday" : shortDate(last, today)}`;
  }
  if (profile) out.account = password ? `${profile.displayName}, ${plural(profile.sessions.length, "device")}` : profile.displayName;
  return out;
}

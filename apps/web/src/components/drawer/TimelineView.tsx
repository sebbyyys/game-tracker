import { useQuery } from "@tanstack/react-query";
import { BookOpen, MapPin, StickyNote, Tag, type LucideIcon } from "lucide-react";
import { useMemo, useState } from "react";
import {
  buildGameTimeline,
  filterGameTimeline,
  formatDuration,
  gameTimelineCounts,
  isWishlist,
  pluralize,
  type GameTimelineDay,
  type GameTimelineFilter,
  type GameTimelineItem,
} from "@gt/core";
import { api } from "../../lib/api.ts";
import { keys } from "../../lib/queries.ts";
import { AchievementsIcon, AgainIcon, BacklogIcon, CalendarIcon, CompletedIcon, DropIcon, PauseIcon, StartIcon, TimeIcon } from "../icons/OwnIcon.tsx";
import { EmptyState, Icon, Skeleton } from "../ui.tsx";
import { formatMinor } from "../wishlist/price.ts";
import { usePriceHistory } from "../wishlist/queries.ts";
import "../../styles/game-timeline.css";
import type { RunEvent } from "./RunsTab.tsx";
import type { DrawerData } from "./shared.tsx";

/** Days shown at first, and added by "Show more". */
const PAGE = 20;
/** As far back as the price endpoint goes. */
const PRICE_DAYS = 3650;

const ICONS: Record<GameTimelineItem["kind"], LucideIcon> = {
  completed: CompletedIcon,
  story: BookOpen,
  dropped: DropIcon,
  stopped: PauseIcon,
  shelved: PauseIcon,
  achievement: AchievementsIcon,
  note: StickyNote,
  area: MapPin,
  played: TimeIcon,
  resumed: AgainIcon,
  started: StartIcon,
  price: Tag,
  released: CalendarIcon,
  added: BacklogIcon,
};

const FILTERS: [GameTimelineFilter, string][] = [
  ["play", "Play"],
  ["achievements", "Achievements"],
  ["notes", "Notes"],
  ["prices", "Prices"],
];

const monthName = (ym: string) => new Date(`${ym}-01T00:00:00`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });
const weekday = (date: string) => new Date(`${date}T00:00:00`).toLocaleDateString("en-GB", { weekday: "short" });

const names = (list: string[]) => (list.length > 3 ? `${list.slice(0, 3).join(", ")} and ${list.length - 3} more` : list.join(", "));

function describe(item: GameTimelineItem, currency: string, wishlist: boolean): React.ReactNode {
  switch (item.kind) {
    case "completed":
      return (
        <>
          <b>{item.mastered ? "Mastered" : "Completed"}</b>
          {item.score === null ? "" : `, scored ${item.score}/10`}
        </>
      );
    case "story":
      return (
        <>
          <b>Finished the story</b>
          {item.minutes === null ? "" : ` at ${formatDuration(item.minutes)}`}
        </>
      );
    case "dropped":
      return <b>Dropped</b>;
    case "stopped":
      return <b>Stopped</b>;
    case "shelved":
      return <b>{item.label}</b>;
    case "resumed":
      return <b>Resumed</b>;
    case "started":
      return <b>Started playing</b>;
    case "released":
      return <b>Released</b>;
    case "added":
      return <b>{wishlist ? "Added to your wishlist" : "You got it"}</b>;
    case "played":
      return (
        <>
          <b>Played</b> {formatDuration(item.minutes)}
        </>
      );
    case "achievement":
      return (
        <>
          <b>{item.names.length === 1 ? "Achievement" : pluralize(item.names.length, "achievement")}</b> {names(item.names)}
        </>
      );
    case "note":
    case "area":
      return (
        <>
          <b>{item.kind === "note" ? "Note" : "Area"}</b> <span className="gtl-text">{item.text}</span>
        </>
      );
    case "price": {
      const now = formatMinor(item.priceMinor, currency);
      if (item.fromMinor === null)
        return (
          <>
            <b>Lowest price {now}</b> at {item.store}
          </>
        );
      return (
        <>
          <b>
            Price {item.priceMinor < item.fromMinor ? "down" : "up"} to {now}
          </b>{" "}
          at {item.store}, was {formatMinor(item.fromMinor, currency)}
        </>
      );
    }
  }
}

/** "2 achievements and 1 ended run have no date, so they aren't listed." Null when everything is dated. */
function undatedLine(achievements: number, endings: number): string | null {
  const parts = [achievements ? pluralize(achievements, "achievement") : "", endings ? pluralize(endings, "ended run") : ""].filter(Boolean);
  if (!parts.length) return null;
  const one = achievements + endings === 1;
  return `${parts.join(" and ")} ${one ? "has" : "have"} no date, so ${one ? "it isn't" : "they aren't"} listed here.`;
}

/** Everything that happened to this game, newest first, under month headings. It only tells; editing is on the other views. */
export function TimelineView({ d }: { d: DrawerData }) {
  const { game, detail, today } = d;
  // The same query as the Runs tab, so the two share what they fetched.
  const events = useQuery({
    queryKey: [...keys.game(game.id), "run-events"],
    queryFn: () => api<{ events: RunEvent[] }>(`/api/games/${game.id}/run-events`),
    enabled: detail.playthroughs.length > 0,
  });
  // Any game may have been on the wishlist once, so there is nothing to tell that from but the prices themselves.
  const prices = usePriceHistory(game.id, PRICE_DAYS);
  const timeline = useMemo(
    () =>
      buildGameTimeline({
        game,
        playthroughs: detail.playthroughs,
        completions: detail.completions,
        achievements: detail.achievements,
        events: events.data?.events,
        prices: prices.data?.series,
        today,
      }),
    [game, detail, events.data, prices.data, today],
  );
  const [picked, setPicked] = useState<GameTimelineFilter | "all">("all");
  const [limit, setLimit] = useState(PAGE);
  // Wait for both, so entries don't slide in above what is being read.
  if (events.isLoading || prices.isLoading) return <Skeleton rows={4} height={40} />;

  const counts = gameTimelineCounts(timeline.days);
  const chips = FILTERS.filter(([id]) => counts[id] > 0);
  const filter = chips.length > 1 && picked !== "all" && counts[picked] > 0 ? picked : "all";
  const days = filterGameTimeline(timeline.days, filter);
  const months = new Map<string, GameTimelineDay[]>();
  for (const day of days.slice(0, limit)) months.set(day.date.slice(0, 7), [...(months.get(day.date.slice(0, 7)) ?? []), day]);
  const undated = undatedLine(filter === "all" || filter === "achievements" ? timeline.undated.achievements : 0, filter === "all" || filter === "play" ? timeline.undated.endings : 0);
  const pick = (id: GameTimelineFilter | "all") => {
    setPicked(id);
    setLimit(PAGE);
  };

  return (
    <div className="gtl">
      {chips.length > 1 ? (
        <div className="gtl-chips" role="group" aria-label="Show in the timeline">
          {([["all", "All"], ...chips] as const).map(([id, label]) => (
            <button key={id} type="button" className="chip" aria-pressed={filter === id} onClick={() => pick(id)}>
              {label} <span className="num">{counts[id]}</span>
            </button>
          ))}
        </div>
      ) : null}
      {events.isError || prices.isError ? <p className="dw-note">Some entries couldn't be loaded. Open the game again to retry.</p> : null}
      {timeline.days.length === 0 ? (
        <EmptyState title="Nothing to show yet">What happens with {game.title} is listed here by date: playing, achievements, notes and prices.</EmptyState>
      ) : null}
      {[...months].map(([month, list]) => (
        <section key={month} aria-label={monthName(month)}>
          <h3 className="dw-h3 gtl-month">{monthName(month)}</h3>
          <ol className="gtl-days">
            {list.map((day) => (
              <li key={day.date} className="gtl-day">
                <time className="gtl-date num" dateTime={day.date}>
                  <b>{Number(day.date.slice(8))}</b> <span>{weekday(day.date)}</span>
                </time>
                <ul className="gtl-items">
                  {day.items.map((item, i) => (
                    <li key={`${item.kind}-${i}`} className={`gtl-item ${item.kind}`}>
                      <span className="gtl-ico">
                        <Icon icon={ICONS[item.kind]} />
                      </span>
                      <span className="gtl-what">
                        {describe(item, prices.data?.currency ?? "GBP", isWishlist(game))}
                        {"run" in item && item.run ? <span className="gtl-run">{item.run}</span> : null}
                      </span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </section>
      ))}
      {days.length > limit ? (
        <button type="button" className="btn sm gtl-more" onClick={() => setLimit((n) => n + PAGE)}>
          Show more
        </button>
      ) : null}
      {undated ? <p className="dw-note">{undated}</p> : null}
    </div>
  );
}

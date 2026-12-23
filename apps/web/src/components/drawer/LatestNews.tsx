import { useQuery } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { api } from "../../lib/api.ts";
import { Icon } from "../ui.tsx";
import { niceDate } from "./shared.tsx";

interface NewsItem {
  id: string;
  title: string;
  url: string;
  date: string;
  excerpt: string;
}

const SHOWN = 3;
const HOUR = 60 * 60_000;

/**
 * The newest Steam posts about a game, at the foot of Overview. Nothing at all is shown while loading, when it fails
 * (or lookups are off) or when there are none, so nothing above ever moves. The text is Steam's: shown as text only.
 */
export function LatestNews({ gameId, appId }: { gameId: number; appId: number }) {
  // Not under "data": editing the game doesn't change the news.
  const q = useQuery({
    queryKey: ["news", gameId, appId],
    queryFn: () => api<{ items: NewsItem[] }>(`/api/games/${gameId}/news`),
    staleTime: HOUR,
    retry: false,
    refetchOnWindowFocus: false,
  });
  if (!q.data?.items.length) return null;
  return (
    <section aria-labelledby="dw-news" className="dw-news">
      <h3 id="dw-news" className="dw-h3">
        Latest news
      </h3>
      <ul>
        {q.data.items.slice(0, SHOWN).map((n) => (
          <li key={n.id}>
            <a href={n.url} target="_blank" rel="noopener noreferrer">
              {n.title}
            </a>
            <span className="dw-note">{niceDate(n.date)}</span>
            {n.excerpt ? <p>{n.excerpt}</p> : null}
          </li>
        ))}
      </ul>
      <a className="btn" href={`https://store.steampowered.com/news/app/${appId}`} target="_blank" rel="noopener noreferrer">
        All news on Steam
        <Icon icon={ExternalLink} />
      </a>
    </section>
  );
}

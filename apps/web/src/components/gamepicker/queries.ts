import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, ApiError } from "../../lib/api.ts";
import type { Candidate, GameSearchResponse } from "./types.ts";

export const MIN_QUERY = 2;

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** A pasted web address (Steam, IGDB, GOG, Epic, Loaded, Wikipedia ...) rather than a title. */
export const looksLikeLink = (term: string) => /^https?:\/\/\S{4,}$/i.test(term.trim());

interface LinkResponse {
  candidate: Candidate | null;
  matchedBy: "steam" | "igdb" | "wikipedia" | "title";
  note: string | null;
}

/** Debounced search through this app's own server. Disabled until the term is long enough. */
export function useGameSearch(term: string, delay = 300) {
  const trimmed = term.trim();
  const dq = useDebounced(trimmed, delay);
  const searching = dq.length >= MIN_QUERY;
  const link = looksLikeLink(trimmed);
  const query = useQuery({
    queryKey: ["gameinfo-search", dq],
    // A pasted link is read on the server (never fetched) and gives the one game it points at.
    queryFn: async ({ signal }): Promise<GameSearchResponse & { note?: string | null }> => {
      if (!looksLikeLink(dq)) return api<GameSearchResponse>("/api/gameinfo/search", { query: { q: dq }, signal });
      const r = await api<LinkResponse>("/api/gameinfo/from-link", { query: { url: dq }, signal });
      return { source: r.candidate?.igdbId != null ? "igdb" : "steam", results: r.candidate ? [r.candidate] : [], note: r.note };
    },
    enabled: searching,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const failure = query.error instanceof ApiError ? query.error : query.error ? new ApiError((query.error as Error).message, 0, "http") : null;
  return {
    query,
    /** The term the results belong to. */
    term: dq,
    /** The input is a pasted link. */
    link,
    /** Explains a link result ("Closest match for ...") or why it found nothing. */
    note: link ? (query.data?.note ?? null) : null,
    /** Typing, or a request is running. */
    loading: trimmed.length >= MIN_QUERY && (trimmed !== dq || (query.isFetching && !query.data)),
    ready: trimmed.length >= MIN_QUERY && trimmed === dq && !!query.data,
    short: trimmed.length < MIN_QUERY,
    unavailable: failure?.status === 503 ? failure : null,
    failure: failure && failure.status !== 503 ? failure : null,
  };
}

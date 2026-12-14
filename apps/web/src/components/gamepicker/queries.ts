import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, ApiError } from "../../lib/api.ts";
import type { GameSearchResponse } from "./types.ts";

export const MIN_QUERY = 2;

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Debounced search through this app's own server. Disabled until the term is long enough. */
export function useGameSearch(term: string, delay = 300) {
  const trimmed = term.trim();
  const dq = useDebounced(trimmed, delay);
  const searching = dq.length >= MIN_QUERY;
  const query = useQuery({
    queryKey: ["gameinfo-search", dq],
    queryFn: ({ signal }) => api<GameSearchResponse>("/api/gameinfo/search", { query: { q: dq }, signal }),
    enabled: searching,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const failure = query.error instanceof ApiError ? query.error : query.error ? new ApiError((query.error as Error).message, 0, "http") : null;
  return {
    query,
    /** The term the results belong to. */
    term: dq,
    /** Typing, or a request is running. */
    loading: trimmed.length >= MIN_QUERY && (trimmed !== dq || (query.isFetching && !query.data)),
    ready: trimmed.length >= MIN_QUERY && trimmed === dq && !!query.data,
    short: trimmed.length < MIN_QUERY,
    unavailable: failure?.status === 503 ? failure : null,
    failure: failure && failure.status !== 503 ? failure : null,
  };
}

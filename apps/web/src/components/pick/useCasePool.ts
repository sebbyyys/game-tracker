import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api.ts";
import type { CaseGame } from "./case-logic.ts";

export interface CasePool {
  totalWeight: number;
  games: CaseGame[];
}
export interface CaseQuery {
  minutes?: number;
  tag?: string;
  wishlist?: boolean;
  linux?: boolean;
}

/** The games a case can open to, with their odds weights. Keyed under "data" so edits elsewhere refresh it. */
export const useCasePool = (o: CaseQuery) =>
  useQuery({
    queryKey: ["data", "pick", "pool", o.minutes ?? null, o.tag ?? "", o.wishlist ?? false, o.linux ?? false] as const,
    queryFn: () => api<CasePool>("/api/pick/pool", { query: { minutes: o.minutes, tag: o.tag || undefined, wishlist: o.wishlist ? 1 : undefined, linux: o.linux ? 1 : undefined } }),
    placeholderData: (prev) => prev,
  });

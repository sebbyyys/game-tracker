import { useQuery } from "@tanstack/react-query";
import { platformIconKey } from "@gt/core";
import { api } from "../../lib/api.ts";

export interface PlatformItem {
  key: string;
  name: string;
  games: number;
  iconUrl: string | null;
}

/** Key starts with "data", so every data refresh also refreshes this. */
export const platformsKey = ["data", "platforms"] as const;

export const usePlatforms = () =>
  useQuery({ queryKey: platformsKey, queryFn: () => api<{ items: PlatformItem[] }>("/api/platforms"), staleTime: 60_000, select: (d) => d.items });

const pickCustom = (d: { items: PlatformItem[] }) => new Map(d.items.filter((p) => p.iconUrl).map((p) => [p.key, p.iconUrl!]));

/** Uploaded icons by canonical key. Empty until loaded (the built-in icon shows meanwhile). */
export const useCustomIcons = () => useQuery({ queryKey: platformsKey, queryFn: () => api<{ items: PlatformItem[] }>("/api/platforms"), staleTime: 60_000, select: pickCustom }).data;

export const customIconFor = (map: Map<string, string> | undefined, name: string) => map?.get(platformIconKey(name)) ?? null;

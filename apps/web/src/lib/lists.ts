import type { GameList, GameListDetail, ListViewMode } from "@gt/core";
import { api, BASE, type Mutation } from "./api.ts";

type Changed = Promise<Mutation<GameListDetail>>;

/** The list requests. Each one is a change you can undo. */
export const listApi = {
  create: (body: { name: string; note?: string | null; numbered?: boolean; gameIds?: number[] }): Changed => api("/api/lists", { method: "POST", json: body }),
  update: (id: number, body: { name?: string; note?: string | null; numbered?: boolean }): Changed => api(`/api/lists/${id}`, { method: "PATCH", json: body }),
  remove: (id: number): Changed => api(`/api/lists/${id}`, { method: "DELETE" }),
  add: (id: number, gameIds: number[]): Changed => api(`/api/lists/${id}/games`, { method: "POST", json: { gameIds } }),
  take: (id: number, gameId: number): Changed => api(`/api/lists/${id}/games/${gameId}`, { method: "DELETE" }),
  takeMany: (id: number, gameIds: number[]): Changed => api(`/api/lists/${id}/games/remove`, { method: "POST", json: { gameIds } }),
  order: (id: number, gameIds: number[]): Changed => api(`/api/lists/${id}/order`, { method: "PUT", json: { gameIds } }),
  /** A game's art as the cover, or null for the automatic one. */
  cover: (id: number, gameId: number | null): Changed => api(`/api/lists/${id}/cover`, { method: "PUT", json: { gameId } }),
  /** Your own picture as the cover: a file, or a link the server downloads. */
  upload: (id: number, picture: File | string): Changed => {
    if (typeof picture === "string") return api(`/api/lists/${id}/cover`, { method: "POST", json: { url: picture } });
    const form = new FormData();
    form.set("file", picture);
    return api(`/api/lists/${id}/cover`, { method: "POST", body: form });
  },
  /** The view this list opens in. A preference, so there is no change to undo. */
  view: (id: number, view: ListViewMode): Promise<GameListDetail> => api(`/api/lists/${id}/view`, { method: "PUT", json: { view } }),
  /** The order of the lists themselves; `ids` is every list. */
  orderAll: (ids: number[]): Promise<Mutation<GameList[]>> => api("/api/lists/order", { method: "PUT", json: { ids } }),
};

/** `picture` is the stored file's name, so the address changes when the picture does. */
export const listCoverUrl = (id: number, picture: string) => `${BASE}/api/lists/${id}/cover?v=${encodeURIComponent(picture)}`;

/** What a saved best-of list is called: "Best of 2026", "Best RPG games of 2026". */
export function bestName(year: string, genre: string): string {
  if (genre) return year ? `Best ${genre} games of ${year}` : `Best ${genre} games`;
  return year ? `Best of ${year}` : "Best of all time";
}

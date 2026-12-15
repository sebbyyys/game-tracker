/** Loaded and CDKeys don't share prices with price sites, so we only link to a search. Never scraped. */
export const loadedUrl = (title: string) => `https://www.loaded.com/#q=${encodeURIComponent(title)}`;

/** GG.deals lists Loaded among its key shops. By Steam app id when known, otherwise a title search. */
export const ggDealsUrl = (title: string, steamAppId: number | null | undefined) =>
  steamAppId ? `https://gg.deals/steam/app/${steamAppId}/` : `https://gg.deals/search/?title=${encodeURIComponent(title)}`;

export const KEYSHOP_NOTE = "Loaded and CDKeys don't share prices with price sites, so check them with the link.";

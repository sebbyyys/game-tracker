/** GG.deals lists key shops. By Steam app id when known, otherwise a title search. */
export const ggDealsUrl = (title: string, steamAppId: number | null | undefined) =>
  steamAppId ? `https://gg.deals/steam/app/${steamAppId}/` : `https://gg.deals/search/?title=${encodeURIComponent(title)}`;

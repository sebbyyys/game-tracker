/** The sort every view of a list shares: a column or field id and a direction. One state drives table headers and the gallery's sort control. */
export interface SortState {
  id: string;
  desc: boolean;
}

/** "wall" is the cover wall and "salon" Lamplight's hang; only Completed offers them. */
export type ViewMode = "table" | "gallery" | "wall" | "salon";

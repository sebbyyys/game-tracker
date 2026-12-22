/** The sort every view of a list shares: a column or field id and a direction. One state drives table headers and the gallery's sort control. */
export interface SortState {
  id: string;
  desc: boolean;
}

/** "wall" is the cover wall; only Completed offers it. */
export type ViewMode = "table" | "gallery" | "wall";

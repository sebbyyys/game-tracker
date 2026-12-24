/**
 * What a build can say about its search. The app itself says nothing (null). The public demo only knows a short list of
 * games, so it says so under the search box and offers titles to try (apps/demo/src/picker.ts).
 */
export interface PickerHint {
  /** Replaces the line under the search box. */
  how: string;
  /** Titles offered while the box is empty. */
  tries: string[];
  /** Replaces the line about where a result's lengths come from. */
  lengths: string;
}

let hint: PickerHint | null = null;
export const setPickerHint = (h: PickerHint) => void (hint = h);
export const pickerHint = () => hint;

import { formatDuration } from "@gt/core";

/** The story fields of a run or a completion. */
interface StoryFields {
  storyOn?: string | null;
  storyMin?: number | null;
}

export const hasStory = (x: StoryFields | null | undefined): boolean => !!x && (x.storyOn != null || x.storyMin != null);

/** What the button that opens the story window says. */
export const storyAction = (x: StoryFields | null | undefined): string => (hasStory(x) ? "Edit story time…" : "Story finished…");

/** "Story 32h 00m", or null without a story time. */
export const storyText = (min: number | null | undefined): string | null => (min == null ? null : `Story ${formatDuration(min)}`);

/** "Story 32h 00m · Everything 61h 00m" at 100%, else "… · Total 40h 00m"; just the total without a story time. */
export const storyAndTotal = (story: number | null | undefined, total: number, mastered: boolean): string =>
  story == null ? formatDuration(total) : `Story ${formatDuration(story)} · ${mastered ? "Everything" : "Total"} ${formatDuration(total)}`;

/** What is wrong between the story fields and the rest, or null. */
export function storyProblem(v: { storyOn: string | null; storyMin: number | null; startedOn: string | null; completedOn: string; playedMin: number | null }): string | null {
  if (v.storyOn && v.completedOn && v.storyOn > v.completedOn) return "Finish the story on or before the day you finished.";
  if (v.storyOn && v.startedOn && v.storyOn < v.startedOn) return "Finish the story on or after the day you started.";
  if (v.storyMin != null && v.playedMin != null && v.playedMin > 0 && v.storyMin > v.playedMin) return "Story hours can't be more than the hours played.";
  return null;
}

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

/** "Story 32h 00m · Everything 61h 00m", or just the total without a story time. */
export const storyAndTotal = (story: number | null | undefined, total: number): string =>
  story == null ? formatDuration(total) : `Story ${formatDuration(story)} · Everything ${formatDuration(total)}`;

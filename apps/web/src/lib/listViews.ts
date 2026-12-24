/** What a list shows and in what order: the logic behind the Lists page, apart from React. */

/** How many of these games are already on a list. */
export const countOn = (listGameIds: readonly number[], gameIds: readonly number[]): number => {
  const on = new Set(listGameIds);
  return gameIds.filter((id) => on.has(id)).length;
};

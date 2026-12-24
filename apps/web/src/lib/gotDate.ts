/**
 * The date the Add game form holds until you change it: today, or a start or finish date it asks for if that is
 * earlier, so you never got a game after you played it.
 */
export const defaultGotDate = (today: string, ...played: (string | null)[]): string => [today, ...played].filter((d): d is string => !!d).sort()[0]!;

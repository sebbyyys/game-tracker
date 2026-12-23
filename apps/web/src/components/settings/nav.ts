import { createContext } from "react";

/** Moves around inside Settings: to a section or topic, and to one row of it when `names` (its title, as shown) is given. */
export const SettingsNav = createContext<((hash: string, names?: string[]) => void) | null>(null);

/** A click the browser should handle itself (new tab, new window). */
export const newTabClick = (e: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }) => e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey;

import { useState } from "react";

/** Whether a look's own view of a list (shelf, cartridge wall) is chosen, remembered in localStorage. Until picked, `unset()`. */
export function useOwnView(key: string, unset: () => boolean = () => true) {
  const [on, setOn] = useState(() => {
    try {
      const v = localStorage.getItem(key);
      return v == null ? unset() : v === "1";
    } catch {
      return true;
    }
  });
  const set = (next: boolean) => {
    setOn(next);
    try {
      localStorage.setItem(key, next ? "1" : "0");
    } catch {
      /* private mode: the choice just lasts for this visit */
    }
  };
  return [on, set] as const;
}

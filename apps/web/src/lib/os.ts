import { useState } from "react";

/** The Linux (and Mac) or Windows choice in Settings, Time sources: guessed from the browser, then remembered on this device. */
export type Os = "linux" | "windows";

export const OS_KEY = "gt-setup-os";
/** `navigator.platform` ("Win32", "Linux x86_64", "MacIntel") or a user agent. Everything that isn't Windows gets the Linux steps. */
export const guessOs = (platform: string): Os => (/^win|windows/i.test(platform) ? "windows" : "linux");
export const readOs = (stored: string | null, platform: string): Os => (stored === "linux" || stored === "windows" ? stored : guessOs(platform));

const stored = () => {
  try {
    return localStorage.getItem(OS_KEY);
  } catch {
    return null;
  }
};

export function useOs(): [Os, (os: Os) => void] {
  const [os, set] = useState<Os>(() => readOs(stored(), navigator.platform || navigator.userAgent));
  return [
    os,
    (next) => {
      set(next);
      try {
        localStorage.setItem(OS_KEY, next);
      } catch {}
    },
  ];
}

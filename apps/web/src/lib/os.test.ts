import { describe, expect, it } from "vitest";
import { guessOs, readOs } from "./os.ts";

describe("the Linux or Windows switch", () => {
  it("starts from the browser's platform, with everything but Windows on the Linux steps", () => {
    for (const p of ["Win32", "Win64", "Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"]) expect(guessOs(p), p).toBe("windows");
    for (const p of ["Linux x86_64", "Linux armv8l", "MacIntel", "iPhone", "Mozilla/5.0 (Macintosh; Darwin)", ""]) expect(guessOs(p), p).toBe("linux");
  });
  it("keeps what was chosen on this device, whatever the browser says", () => {
    expect(readOs("linux", "Win32")).toBe("linux");
    expect(readOs("windows", "Linux x86_64")).toBe("windows");
  });
  it("ignores a stored value it doesn't know", () => {
    expect(readOs("plan9", "Win32")).toBe("windows");
    expect(readOs(null, "MacIntel")).toBe("linux");
  });
});

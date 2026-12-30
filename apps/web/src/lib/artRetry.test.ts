import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createArtRetry, probeImage, type ProbeResult } from "./artRetry.ts";

/** A probe that answers what `answer` says now and keeps what it was asked. */
function fake(answer: ProbeResult = "later") {
  const f = { answer, asked: [] as string[], probe: async (src: string) => (f.asked.push(src), f.answer) };
  return f;
}
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("art retry", () => {
  it("falls back at once, probes in the background and puts the picture back", async () => {
    const f = fake("ok");
    const s = createArtRetry(f.probe);
    const told = vi.fn();
    s.subscribe("a", told);
    s.fail("a");
    expect(s.failed("a")).toBe(true);
    expect(told).toHaveBeenCalledTimes(1);
    await tick();
    expect(f.asked).toEqual(["a"]);
    expect(s.failed("a")).toBe(false);
    expect(told).toHaveBeenCalledTimes(2);
  });

  it("never asks again for a picture that isn't there", async () => {
    const f = fake("gone");
    const s = createArtRetry(f.probe);
    const off = s.subscribe("a", () => {});
    s.fail("a");
    await tick(100_000);
    s.wake();
    off();
    await tick();
    s.subscribe("a", () => {});
    s.fail("a");
    await tick(100_000);
    expect(f.asked).toHaveLength(1);
    expect(s.failed("a")).toBe(true);
  });

  it("tries after 3, 15 and 60 s, then only when something happens, at most once in 10 s", async () => {
    const f = fake("later");
    const s = createArtRetry(f.probe);
    s.subscribe("a", () => {});
    s.fail("a");
    await tick();
    expect(f.asked).toHaveLength(1);
    await tick(2_999);
    expect(f.asked).toHaveLength(1);
    await tick(1);
    expect(f.asked).toHaveLength(2);
    await tick(15_000);
    expect(f.asked).toHaveLength(3);
    await tick(60_000);
    expect(f.asked).toHaveLength(4);
    await tick(600_000);
    expect(f.asked).toHaveLength(4);
    expect(vi.getTimerCount()).toBe(0);
    s.wake();
    await tick();
    expect(f.asked).toHaveLength(5);
    s.wake();
    await tick();
    expect(f.asked).toHaveLength(5);
    await tick(10_000);
    f.answer = "ok";
    s.wake();
    await tick();
    expect(f.asked).toHaveLength(6);
    expect(s.failed("a")).toBe(false);
  });

  it("probes once for many boxes and tells only those concerned", async () => {
    const f = fake("ok");
    const s = createArtRetry(f.probe);
    const a1 = vi.fn();
    const a2 = vi.fn();
    const b = vi.fn();
    s.subscribe("a", a1);
    s.subscribe("a", a2);
    s.subscribe("b", b);
    s.fail("a");
    s.fail("a");
    await tick();
    expect(f.asked).toEqual(["a"]);
    expect(a1).toHaveBeenCalledTimes(2);
    expect(a2).toHaveBeenCalledTimes(2);
    expect(b).not.toHaveBeenCalled();
  });

  it("runs at most 4 probes at a time", async () => {
    const done: (() => void)[] = [];
    let asked = 0;
    const s = createArtRetry(() => (asked++, new Promise<ProbeResult>((resolve) => done.push(() => resolve("ok")))));
    for (let i = 0; i < 10; i++) {
      s.subscribe(`p${i}`, () => {});
      s.fail(`p${i}`);
    }
    await tick();
    expect(asked).toBe(4);
    done[0]!();
    await tick();
    expect(asked).toBe(5);
  });

  it("leaves no timer when nothing on screen needs the picture, and takes it up again", async () => {
    const f = fake("later");
    const s = createArtRetry(f.probe);
    const off = s.subscribe("a", () => {});
    s.fail("a");
    await tick();
    off();
    await tick();
    expect(vi.getTimerCount()).toBe(0);
    s.wake();
    await tick(100_000);
    expect(f.asked).toHaveLength(1);
    // The error may arrive before the box listens.
    s.fail("b");
    s.subscribe("b", () => {});
    await tick();
    expect(f.asked).toEqual(["a", "b"]);
  });

  it("gives up on a file that answers but never shows, after 2 rounds", async () => {
    const f = fake("ok");
    const s = createArtRetry(f.probe);
    s.subscribe("a", () => {});
    for (let i = 0; i < 5; i++) {
      s.fail("a");
      await tick(100_000);
    }
    expect(f.asked).toHaveLength(2);
    expect(s.failed("a")).toBe(true);
  });

  it("forgets the rounds once the picture has shown", async () => {
    const f = fake("ok");
    const s = createArtRetry(f.probe);
    s.subscribe("a", () => {});
    for (let i = 0; i < 4; i++) {
      s.fail("a");
      await tick();
      s.loaded("a");
    }
    expect(f.asked).toHaveLength(4);
  });
});

describe("probeImage", () => {
  const stub = (status: number | "offline") => {
    const calls: [string, RequestInit][] = [];
    vi.stubGlobal("fetch", async (src: string, init: RequestInit) => {
      calls.push([src, init]);
      if (status === "offline") throw new TypeError("fetch failed");
      return new Response("x", { status });
    });
    return calls;
  };

  it("goes past the HTTP cache, with the same-origin cookie", async () => {
    const calls = stub(200);
    expect(await probeImage("/api/x")).toBe("ok");
    expect(calls[0]![0]).toBe("/api/x");
    expect(calls[0]![1]).toMatchObject({ cache: "reload", credentials: "same-origin" });
  });

  it("reads 404 and 410 as gone, anything else as worth another try", async () => {
    for (const [status, want] of [[404, "gone"], [410, "gone"], [401, "later"], [500, "later"], [503, "later"], ["offline", "later"]] as const) {
      stub(status);
      expect(await probeImage("/api/x")).toBe(want);
    }
  });
});

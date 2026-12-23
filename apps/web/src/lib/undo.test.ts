import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cover, dismiss, hold, release, toast, undo, useToasts, type Toast } from "./undo.ts";

type Undone = { result: { message?: string } };
const api = vi.hoisted(() => ({ undoActivity: vi.fn(async (): Promise<{ result: { message?: string } }> => ({ result: {} })) }));
vi.mock("./queries.ts", () => ({ undoActivity: api.undoActivity, queryClient: { invalidateQueries: async () => {} } }));
// The store is read through a React hook; hand back its snapshot so the test needs no rendering.
vi.mock("react", () => ({ useSyncExternalStore: (_: unknown, get: () => unknown) => get() }));
const shown = () => useToasts();
const messages = () => shown().map((t: Toast) => t.message);

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  for (const t of [...shown()]) dismiss(t.id);
  vi.useRealTimers();
});

describe("toast timer", () => {
  it("runs out after 7 seconds, 10.5 for an error", () => {
    toast("a");
    toast("b", { tone: "error" });
    vi.advanceTimersByTime(6999);
    expect(messages()).toEqual(["a", "b"]);
    vi.advanceTimersByTime(1);
    expect(messages()).toEqual(["b"]);
    vi.advanceTimersByTime(3500);
    expect(messages()).toEqual([]);
  });

  it("stops while held and carries on with what was left", () => {
    const id = toast("a");
    vi.advanceTimersByTime(3000);
    hold(id, "pointer");
    vi.advanceTimersByTime(60_000);
    expect(shown()[0]).toMatchObject({ held: true, left: 4000 });
    release(id, "pointer");
    vi.advanceTimersByTime(3999);
    expect(messages()).toEqual(["a"]);
    vi.advanceTimersByTime(1);
    expect(messages()).toEqual([]);
  });

  it("gives at least 2 seconds after a hold", () => {
    const id = toast("a");
    vi.advanceTimersByTime(6500);
    hold(id, "focus");
    release(id, "focus");
    vi.advanceTimersByTime(1999);
    expect(messages()).toEqual(["a"]);
    vi.advanceTimersByTime(1);
    expect(messages()).toEqual([]);
  });

  it("waits for both the pointer and focus to leave", () => {
    const id = toast("a");
    hold(id, "pointer");
    hold(id, "focus");
    release(id, "pointer");
    vi.advanceTimersByTime(60_000);
    expect(messages()).toEqual(["a"]);
    release(id, "focus");
    release(id, "focus");
    vi.advanceTimersByTime(7000);
    expect(messages()).toEqual([]);
  });

  it("drops the oldest unused message to make room, never one in use", () => {
    const a = toast("a");
    toast("b");
    toast("c");
    hold(a, "pointer");
    toast("d");
    expect(messages()).toEqual(["a", "c", "d"]);
    toast("e");
    expect(messages()).toEqual(["a", "d", "e"]);
  });

  it("shows Undone. for 2 seconds, or for as long as it is held", async () => {
    toast("a", { activityId: 1 });
    await undo(shown()[0]!);
    expect(shown()[0]).toMatchObject({ message: "Undone.", undone: true, held: false, life: 2000, left: 2000 });
    vi.advanceTimersByTime(2000);
    expect(messages()).toEqual([]);

    const id = toast("b", { activityId: 2 });
    hold(id, "pointer");
    await undo(shown()[0]!);
    vi.advanceTimersByTime(60_000);
    expect(messages()).toEqual(["Undone."]);
    release(id, "pointer");
    vi.advanceTimersByTime(2000);
    expect(messages()).toEqual([]);
  });

  it("does not run out while the undo request is on its way", async () => {
    let done = (_: Undone) => {};
    api.undoActivity.mockImplementationOnce(() => new Promise<Undone>((r) => (done = r)));
    toast("a", { activityId: 3 });
    vi.advanceTimersByTime(6900);
    const pending = undo(shown()[0]!);
    vi.advanceTimersByTime(30_000);
    expect(messages()).toEqual(["a"]);
    done({ result: {} });
    await pending;
    expect(messages()).toEqual(["Undone."]);
  });

  it("says what is back, a little longer, when the server can name it", async () => {
    api.undoActivity.mockResolvedValueOnce({ result: { message: "Undone. The priority of Hades is High again." } });
    toast("a", { activityId: 4 });
    await undo(shown()[0]!);
    expect(shown()[0]).toMatchObject({ message: "Undone. The priority of Hades is High again.", undone: true, life: 4000, left: 4000 });
  });

  it("stays at Undone. when two changes are taken back at once", async () => {
    api.undoActivity.mockResolvedValue({ result: { message: "Undone: Added 1h 00m to Hades" } });
    toast("a", { activityId: 6, thenUndo: [5] });
    await undo(shown()[0]!);
    expect(messages()).toEqual(["Undone."]);
    api.undoActivity.mockResolvedValue({ result: {} });
  });
});

describe("a toast covered by a newer one (phones)", () => {
  it("waits, and comes back with what was left", () => {
    const id = toast("a", { activityId: 1 });
    vi.advanceTimersByTime(1000);
    cover(id, true);
    cover(id, true);
    vi.advanceTimersByTime(60_000);
    expect(shown()[0]).toMatchObject({ held: true, left: 6000 });
    cover(id, false);
    vi.advanceTimersByTime(5999);
    expect(messages()).toEqual(["a"]);
    vi.advanceTimersByTime(1);
    expect(messages()).toEqual([]);
  });

  it("forgets a pointer or focus that was on it, so it cannot stick", () => {
    const id = toast("a", { activityId: 1 });
    hold(id, "pointer");
    hold(id, "focus");
    cover(id, true);
    cover(id, false);
    vi.advanceTimersByTime(7000);
    expect(messages()).toEqual([]);
  });

  it("makes room by dropping one with nothing to undo before a waiting Undo", () => {
    cover(toast("undo me", { activityId: 1 }), true);
    cover(toast("undo me too", { activityId: 2 }), true);
    toast("note");
    toast("another note");
    expect(messages()).toEqual(["undo me", "undo me too", "another note"]);
  });

  it("drops the oldest waiting Undo when all can be undone, so the pile stays at three", () => {
    for (const n of [1, 2, 3]) cover(toast(`u${n}`, { activityId: n }), true);
    toast("u4", { activityId: 4 });
    expect(messages()).toEqual(["u2", "u3", "u4"]);
  });
});

import { describe, expect, it } from "vitest";
import { ACTION_W, dragAxis, nearEdge, settleSheet, speedOf, swipeOffset, swipeRest } from "./gestures.ts";

describe("edges", () => {
  it("leaves 24px at each side to the Back gesture", () => {
    expect([0, 23, 24, 195, 366, 367, 390].map((x) => nearEdge(x, 390))).toEqual([true, true, false, false, false, true, true]);
  });
});

describe("drag axis", () => {
  it("waits until the finger has moved", () => {
    expect(dragAxis(6, 6)).toBeNull();
  });
  it("takes only a clearly sideways drag as sideways", () => {
    expect(dragAxis(20, 4)).toBe("x");
    expect(dragAxis(-20, 4)).toBe("x");
    expect(dragAxis(20, 16)).toBe("y");
    expect(dragAxis(2, -30)).toBe("y");
  });
});

describe("speed", () => {
  it("looks at the last 100 ms only", () => {
    expect(speedOf([[0, 0], [500, 200], [550, 250]], 560)).toBe(1);
    expect(speedOf([[0, 0], [20, 100]], 400)).toBe(0);
  });
});

describe("sheet", () => {
  const full = 800;
  const half = 480;
  const slow = (from: "full" | "half", visible: number) => settleSheet(from, visible, 0, full, half);
  it("goes back after a short slow pull", () => {
    expect(slow("full", 760)).toBe("full");
    expect(slow("half", 440)).toBe("half");
    expect(slow("half", 520)).toBe("half");
  });
  it("moves one height after a longer pull", () => {
    expect(slow("full", 700)).toBe("half");
    expect(slow("half", 560)).toBe("full");
  });
  it("closes when pulled well under half, from either height", () => {
    expect(slow("half", 380)).toBe("close");
    expect(slow("full", 300)).toBe("close");
    expect(slow("full", 400)).toBe("half");
  });
  it("lets a flick move on", () => {
    expect(settleSheet("full", 750, 1, full, half)).toBe("half");
    expect(settleSheet("half", 440, 1, full, half)).toBe("close");
    expect(settleSheet("half", 510, -1, full, half)).toBe("full");
    expect(settleSheet("half", 470, 1, full, half)).toBe("half"); // barely moved: a tremor, not a flick
  });
});

describe("swipe rows", () => {
  const both = { start: true, end: true };
  it("does not move towards a side that has no action", () => {
    expect(swipeOffset(60, { start: false, end: true })).toBe(0);
    expect(swipeOffset(-60, { start: false, end: true })).toBe(-60);
  });
  it("stiffens past the action", () => {
    expect(swipeOffset(ACTION_W + 100, both)).toBe(ACTION_W + 20);
    expect(swipeOffset(-(ACTION_W + 100), both)).toBe(-(ACTION_W + 20));
  });
  it("stays open past halfway or on a flick, and shuts on a flick back", () => {
    expect(swipeRest(30, 0)).toBeNull();
    expect(swipeRest(60, 0)).toBe("start");
    expect(swipeRest(-60, 0)).toBe("end");
    expect(swipeRest(-30, -1)).toBe("end");
    expect(swipeRest(80, -1)).toBeNull();
    expect(swipeRest(-10, -1)).toBeNull();
    expect(swipeRest(0, 2)).toBeNull();
  });
});

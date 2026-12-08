import { describe, expect, test } from "vitest";
import { pageRailSide } from "./pageRail";
import type { PageRailMode } from "#lib/tauri/bindings.ts";

describe("pageRailSide", () => {
  test("off hides the rail whatever the toolbar and page count", () => {
    for (const dock of ["top", "bottom", "left", "right"] as const) {
      expect(pageRailSide("off", dock, 10)).toBeUndefined();
    }
  });

  test("a single page has nothing to switch to", () => {
    expect(pageRailSide("left_hand", "top", 1)).toBeUndefined();
    expect(pageRailSide("right_hand", "top", 0)).toBeUndefined();
  });

  test("left hand: the right edge, moved left only when the toolbar is docked right", () => {
    expect(pageRailSide("left_hand", "top", 3)).toBe("right");
    expect(pageRailSide("left_hand", "bottom", 3)).toBe("right");
    expect(pageRailSide("left_hand", "left", 3)).toBe("right");
    expect(pageRailSide("left_hand", "right", 3)).toBe("left");
  });

  test("right hand: the left edge, moved right only when the toolbar is docked left", () => {
    expect(pageRailSide("right_hand", "top", 3)).toBe("left");
    expect(pageRailSide("right_hand", "bottom", 3)).toBe("left");
    expect(pageRailSide("right_hand", "right", 3)).toBe("left");
    expect(pageRailSide("right_hand", "left", 3)).toBe("right");
  });

  test("the two hands are on opposite edges unless the toolbar sits on the rail's edge", () => {
    expect(pageRailSide("left_hand", "top", 3)).not.toBe(pageRailSide("right_hand", "top", 3));
    expect(pageRailSide("left_hand", "bottom", 3)).not.toBe(pageRailSide("right_hand", "bottom", 3));
  });

  test("an unknown or missing mode hides the rail", () => {
    expect(pageRailSide(undefined, "top", 3)).toBeUndefined();
    expect(pageRailSide("nope" as PageRailMode, "top", 3)).toBeUndefined();
  });
});

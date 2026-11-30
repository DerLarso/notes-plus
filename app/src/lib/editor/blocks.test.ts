import { describe, expect, it } from "vitest";
import type { Block, Point } from "#lib/tauri/bindings.ts";
import { blockInPolygon } from "./blocks";

const loop = (x: number, y: number, w: number, h: number): Point[] => [
  { x, y, pressure: 0.5 },
  { x: x + w, y, pressure: 0.5 },
  { x: x + w, y: y + h, pressure: 0.5 },
  { x, y: y + h, pressure: 0.5 },
];

const image: Block = { type: "Image", id: "i", asset: "a", x: 0, y: 0, width: 1000, height: 600 };

describe("blockInPolygon for boxes", () => {
  it("touch: a loop across an edge selects it, though no corner is inside", () => {
    expect(blockInPolygon(image, loop(400, -50, 100, 100))).toBe(true);
  });

  it("touch: a small loop drawn inside the box selects it", () => {
    expect(blockInPolygon(image, loop(300, 200, 50, 50))).toBe(true);
  });

  it("touch: a loop beside the box does not", () => {
    expect(blockInPolygon(image, loop(1100, 0, 50, 50))).toBe(false);
  });

  it("contain: only a loop around the whole box", () => {
    expect(blockInPolygon(image, loop(-10, -10, 1020, 620), "contain")).toBe(true);
    expect(blockInPolygon(image, loop(400, -50, 100, 100), "contain")).toBe(false);
  });
});

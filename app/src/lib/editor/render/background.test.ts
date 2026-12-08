import { describe, expect, it } from "vitest";
import { isDarkPaper } from "../inkColor";
import { PAPER_BACKGROUND, resolveBackground, TRANSPARENT_BACKGROUND } from "./background";

const PAPER = "#fdf6e3";
const DARK_PAPER = "#1e1e2e";

describe("resolveBackground", () => {
  it("paper is the page's own paper: colour, PDF, date and ruling", () => {
    expect(resolveBackground({ mode: "paper", pattern: true }, PAPER)).toEqual({
      fill: PAPER,
      paper: true,
      pattern: true,
      ink: PAPER,
    });
  });

  it("paper with the ruling switched off keeps the paper and drops the ruling", () => {
    const r = resolveBackground({ mode: "paper", pattern: false }, PAPER);
    expect(r.paper).toBe(true);
    expect(r.pattern).toBe(false);
  });

  it("white is a plain sheet: no paper, no PDF, the ruling only when asked", () => {
    expect(resolveBackground({ mode: "white", pattern: false }, DARK_PAPER)).toEqual({
      fill: "#ffffff",
      paper: false,
      pattern: false,
      ink: "#ffffff",
    });
    expect(resolveBackground({ mode: "white", pattern: true }, DARK_PAPER).pattern).toBe(true);
  });

  it("colour fills with the chosen colour, and ink follows that colour, not the page's paper", () => {
    const light = resolveBackground({ mode: "colour", colour: "#ffffcc", pattern: true }, DARK_PAPER);
    expect(light).toEqual({ fill: "#ffffcc", paper: false, pattern: true, ink: "#ffffcc" });
    const dark = resolveBackground({ mode: "colour", colour: "#101820", pattern: false }, PAPER);
    expect(dark.fill).toBe("#101820");
    expect(dark.ink).toBe("#101820");
    expect(isDarkPaper(dark.ink)).toBe(true);
  });

  it("transparent leaves nothing behind, never draws a ruling, and keeps the page's ink decision", () => {
    expect(resolveBackground({ mode: "transparent", pattern: true }, DARK_PAPER)).toEqual({
      fill: null,
      paper: false,
      pattern: false,
      ink: DARK_PAPER,
    });
  });

  it("transparent falls back to white for opaque formats (JPEG, PDF)", () => {
    expect(resolveBackground({ mode: "transparent", pattern: true }, DARK_PAPER, true)).toEqual({
      fill: "#ffffff",
      paper: false,
      pattern: false,
      ink: "#ffffff",
    });
  });

  it("the old paper flag maps onto the modes", () => {
    expect(resolveBackground(PAPER_BACKGROUND, PAPER)).toEqual(resolveBackground({ mode: "paper", pattern: true }, PAPER));
    expect(resolveBackground(TRANSPARENT_BACKGROUND, PAPER)).toEqual(resolveBackground({ mode: "transparent", pattern: false }, PAPER));
  });
});

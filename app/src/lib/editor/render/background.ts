/*
 * What an export draws behind the ink. One pure function decides it, so the
 * raster, SVG and PDF renderers agree (what you see is what you export).
 */

/**
 * "paper": the page's own paper (colour, date, imported PDF), as in the editor.
 * "white" and "colour": a plain sheet, with no paper and no PDF.
 * "transparent": nothing behind the ink (PNG and SVG only).
 */
export type BackgroundMode = "paper" | "white" | "transparent" | "colour";

export interface BackgroundOptions {
  mode: BackgroundMode;
  /** The colour for "colour", as `#rrggbb`. */
  colour?: string;
  /** The ruling and paper pattern on top. Never drawn on "transparent". */
  pattern: boolean;
}

export interface ResolvedBackground {
  /** Solid colour painted behind everything; `null` leaves it transparent. */
  fill: string | null;
  /**
   * Draw the page's paper: its colour, date and imported PDF. Only "paper".
   * Otherwise `fill` covers the whole output instead.
   */
  paper: boolean;
  /** Draw the ruling (and the page's Background layer) on the paper area. */
  pattern: boolean;
  /** The colour ink is adapted to, and checked for dark paper against. */
  ink: string;
}

/** What `paper: true` meant before the background modes. */
export const PAPER_BACKGROUND: BackgroundOptions = { mode: "paper", pattern: true };
/** What `paper: false` meant before the background modes. */
export const TRANSPARENT_BACKGROUND: BackgroundOptions = { mode: "transparent", pattern: false };

const WHITE = "#ffffff";

/**
 * The background of `page`-like output with `paperColour` as its paper.
 * `opaque`: the format has no transparency (JPEG, PDF), so "transparent"
 * becomes white. Ink follows the colour behind it, so black ink on a chosen
 * dark colour is lightened as it is on dark paper; with nothing behind it
 * ("transparent" in PNG or SVG), ink follows the page's paper as before.
 */
export function resolveBackground(o: BackgroundOptions, paperColour: string, opaque = false): ResolvedBackground {
  switch (o.mode) {
    case "paper":
      return { fill: paperColour, paper: true, pattern: o.pattern, ink: paperColour };
    case "white":
      return { fill: WHITE, paper: false, pattern: o.pattern, ink: WHITE };
    case "colour": {
      const colour = o.colour ?? WHITE;
      return { fill: colour, paper: false, pattern: o.pattern, ink: colour };
    }
    case "transparent":
      if (opaque) return { fill: WHITE, paper: false, pattern: false, ink: WHITE };
      return { fill: null, paper: false, pattern: false, ink: paperColour };
  }
}

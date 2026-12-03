import type { Block, Page, Point } from "#lib/tauri/bindings.ts";
import {
  boundsIntersect,
  getStrokeBounds,
  type ContentBounds,
  type Point2D,
} from "#lib/util/canvasBounds.ts";
import {
  edgesNear,
  isPointInPolygon,
  polylineCrossesPolygon,
  polylineCrossesSegments,
  polylineNearSegments,
} from "#lib/util/geometry.ts";
import { prunePaths } from "./render/strokes";
import { prunePlain } from "./plain.svelte";
import { layoutText } from "./text";

/*
 * Every block-type-specific decision lives here, behind an exhaustive
 * `switch (b.type)`. Adding a variant to `Block` in Rust makes each of these
 * fail to compile (via `assertNever`) until it is handled, instead of
 * silently falling through somewhere in the editor.
 *
 * Invariant (relied on by history and the render caches): blocks are never
 * mutated in place. Every content change returns a new block with a new id.
 */

export type StrokeBlock = Extract<Block, { type: "Stroke" }>;
export type TextBlock = Extract<Block, { type: "Text" }>;
export type ImageBlock = Extract<Block, { type: "Image" }>;

export function assertNever(x: never): never {
  throw new Error(`Unhandled block: ${JSON.stringify(x)}`);
}

export const isStroke = (b: Block): b is StrokeBlock => b.type === "Stroke";

export function newId() {
  return crypto.randomUUID();
}

// Bounds by block id. Safe because a block's content never changes under the
// same id. Hit by culling on every frame and by the eraser on every move.
const boundsCache = new Map<string, ContentBounds | null>();

/** Axis-aligned bounds in content space, or `null` for an empty block. */
export function blockBounds(b: Block): ContentBounds | null {
  let r = boundsCache.get(b.id);
  if (r === undefined) {
    r = computeBounds(b);
    boundsCache.set(b.id, r);
  }
  return r;
}

/** Forgets cached geometry for every block id not in `live`. */
export function pruneBlockCaches(live: Set<string>) {
  for (const id of boundsCache.keys()) if (!live.has(id)) boundsCache.delete(id);
  prunePaths(live);
  prunePlain(live);
}

/** Forgets cached text bounds, e.g. once the real font has loaded. */
export function clearTextBounds() {
  boundsCache.clear();
}

/** The attachment a block shows, if any (a key into `NoteData.assets`). */
export function blockAsset(b: Block): string | null {
  switch (b.type) {
    case "Image":
      return b.asset;
    case "Stroke":
    case "Text":
      return null;
    default:
      return assertNever(b);
  }
}

/**
 * Every attachment the pages refer to: PDF backgrounds and image blocks.
 * Mirrors `NoteData::used_assets` in Rust, which decides what a save keeps.
 */
export function usedAssets(pages: Page[]): Set<string> {
  const used = new Set<string>();
  for (const page of pages) {
    if (page.background_asset) used.add(page.background_asset);
    for (const layer of page.layers)
      for (const b of layer.blocks) {
        const a = blockAsset(b);
        if (a) used.add(a);
      }
  }
  return used;
}

function computeBounds(b: Block): ContentBounds | null {
  switch (b.type) {
    case "Stroke":
      return getStrokeBounds(b);
    case "Text": {
      const { height } = layoutText(b.text, b.width, b.font_size);
      return rect(b.x, b.y, b.width, height);
    }
    case "Image":
      return rect(b.x, b.y, b.width, b.height);
    default:
      return assertNever(b);
  }
}

/** Returns a moved copy with a fresh id. */
export function translateBlock(b: Block, dx: number, dy: number): Block {
  switch (b.type) {
    case "Stroke":
      return {
        ...b,
        id: newId(),
        points: b.points.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })),
      };
    case "Text":
    case "Image":
      return { ...b, id: newId(), x: b.x + dx, y: b.y + dy };
    default:
      return assertNever(b);
  }
}

/** A deep-enough copy with a fresh id, for duplicate/paste. */
export function cloneBlock(b: Block): Block {
  return translateBlock(b, 0, 0);
}

/**
 * Scales a block by `s` around `anchor` (the corner that stays put).
 * By default ink gets thicker or thinner with it and text changes its font
 * size, so the result looks like a zoomed copy. With `keepWidths`, strokes
 * keep their line width and text its font size: only positions, lengths
 * and the wrap width change. Images are resized either way.
 *
 * `s` may also be a separate factor per axis (an edge handle stretches one).
 * A stretch always keeps widths and font sizes: there is no one factor for
 * them, and a line made longer should not get thicker.
 */
export function scaleBlock(
  b: Block,
  s: number | Point2D,
  anchor: Point2D,
  { keepWidths = false }: { keepWidths?: boolean } = {},
): Block {
  const k = typeof s === "number" ? { x: s, y: s } : s;
  const w = keepWidths || k.x !== k.y ? 1 : k.x;
  const sx = (x: number) => anchor.x + (x - anchor.x) * k.x;
  const sy = (y: number) => anchor.y + (y - anchor.y) * k.y;
  switch (b.type) {
    case "Stroke":
      return {
        ...b,
        id: newId(),
        thickness: b.thickness * w,
        points: b.points.map((p) => ({ ...p, x: sx(p.x), y: sy(p.y) })),
      };
    case "Text":
      return {
        ...b,
        id: newId(),
        x: sx(b.x),
        y: sy(b.y),
        width: b.width * k.x,
        font_size: b.font_size * w,
      };
    case "Image":
      return {
        ...b,
        id: newId(),
        x: sx(b.x),
        y: sy(b.y),
        width: b.width * k.x,
        height: b.height * k.y,
      };
    default:
      return assertNever(b);
  }
}

/**
 * Moving, scaling and rotating in one: `from` goes to `to`, and everything
 * else turns by `angle` (radians) and scales by `scale` around it. A drag
 * is `scale` 1 and `angle` 0; a two-finger pinch sets all four.
 */
export interface Similarity {
  from: Point2D;
  to: Point2D;
  scale: number;
  angle: number;
}

export function mapPoint(t: Similarity, p: Point2D): Point2D {
  const dx = p.x - t.from.x;
  const dy = p.y - t.from.y;
  const c = Math.cos(t.angle) * t.scale;
  const s = Math.sin(t.angle) * t.scale;
  return { x: t.to.x + c * dx - s * dy, y: t.to.y + s * dx + c * dy };
}

/** Where a block's centre goes under `t` (text and images stay upright). */
function mappedCentre(b: Block, t: Similarity): Point2D | null {
  const bounds = blockBounds(b);
  if (!bounds) return null;
  return mapPoint(t, { x: bounds.min.x + bounds.width / 2, y: bounds.min.y + bounds.height / 2 });
}

/**
 * Applies a `Similarity` to a block. Ink follows exactly (its points are
 * mapped). Text and images have no stored rotation, so they stay upright:
 * their centre is mapped and their size scaled. Line widths and font sizes
 * scale too unless `keepWidths` (as in `scaleBlock`).
 */
export function transformBlock(
  b: Block,
  t: Similarity,
  { keepWidths = false }: { keepWidths?: boolean } = {},
): Block {
  const w = keepWidths ? 1 : t.scale;
  switch (b.type) {
    case "Stroke":
      return {
        ...b,
        id: newId(),
        thickness: b.thickness * w,
        points: b.points.map((p) => ({ ...p, ...mapPoint(t, p) })),
      };
    case "Text": {
      const c = mappedCentre(b, t);
      if (!c) return b;
      const width = b.width * t.scale;
      // Its height follows from the layout; scaling it alike keeps the centre.
      const height = (blockBounds(b)?.height ?? 0) * w;
      return {
        ...b,
        id: newId(),
        x: c.x - width / 2,
        y: c.y - height / 2,
        width,
        font_size: b.font_size * w,
      };
    }
    case "Image": {
      const c = mappedCentre(b, t);
      if (!c) return b;
      const width = b.width * t.scale;
      const height = b.height * t.scale;
      return { ...b, id: newId(), x: c.x - width / 2, y: c.y - height / 2, width, height };
    }
    default:
      return assertNever(b);
  }
}

/**
 * Mirrors a block horizontally (`"x"`, left-to-right across `center.x`) or
 * vertically (`"y"`, top-to-bottom across `center.y`). Ink points reflect
 * exactly; text and images stay upright (like rotation) while their box
 * reflects to the mirrored position.
 */
export function mirrorBlock(b: Block, axis: "x" | "y", center: Point2D): Block {
  const mx = (x: number) => 2 * center.x - x;
  const my = (y: number) => 2 * center.y - y;
  switch (b.type) {
    case "Stroke":
      return {
        ...b,
        id: newId(),
        points: b.points.map((p) =>
          axis === "x" ? { ...p, x: mx(p.x) } : { ...p, y: my(p.y) },
        ),
      };
    case "Text": {
      const h = blockBounds(b)?.height ?? 0;
      return axis === "x"
        ? { ...b, id: newId(), x: mx(b.x + b.width) }
        : { ...b, id: newId(), y: my(b.y + h) };
    }
    case "Image":
      return axis === "x"
        ? { ...b, id: newId(), x: mx(b.x + b.width) }
        : { ...b, id: newId(), y: my(b.y + b.height) };
    default:
      return assertNever(b);
  }
}

/** The block's colour, or `null` if it has none (images). */
export function blockColor(b: Block): string | null {
  switch (b.type) {
    case "Stroke":
    case "Text":
      return b.color;
    case "Image":
      return null;
    default:
      return assertNever(b);
  }
}

/** Returns a recoloured copy, or the same block if colour does not apply. */
export function recolorBlock(b: Block, color: string): Block {
  switch (b.type) {
    case "Stroke":
      // A tint (fill in the ink's colour) follows the ink.
      if (b.color === color) return b;
      return { ...b, id: newId(), color, ...(b.fill === b.color ? { fill: color } : {}) };
    case "Text":
      return b.color === color ? b : { ...b, id: newId(), color };
    case "Image":
      return b;
    default:
      return assertNever(b);
  }
}

/** Whether a closed lasso polygon selects this block. */
/**
 * How the lasso decides: "touch" selects a block as soon as any part of it
 * is inside the loop; "contain" only when all of it is (e.g. text written
 * over an image, without the image).
 */
export type LassoMode = "touch" | "contain";

export function blockInPolygon(b: Block, polygon: Point[], mode: LassoMode = "touch"): boolean {
  const inside = (p: Point2D) => isPointInPolygon(p, polygon);
  switch (b.type) {
    // Points and segments: a ruler line or a shape edge has few points,
    // so a lasso across the middle of it contains none of them.
    // A filled shape is also hit by a loop drawn inside its area.
    case "Stroke": {
      // The loop's edges that come near the stroke. With none, the loop
      // cannot cross it and is not inside its box: the stroke lies wholly
      // inside or wholly outside, and one point tells which. Most strokes
      // on a page are like that, and testing every point against every
      // edge of a long loop was the slow part.
      const bounds = blockBounds(b);
      if (!bounds) return false;
      const near = edgesNear(polygon, bounds);
      if (near.length === 0) return inside(b.points[0]);
      return mode === "contain"
        ? b.points.every(inside) && !polylineCrossesSegments(b.points, near)
        : b.points.some(inside) ||
            polylineNearSegments(b.points, near, b.thickness / 2) ||
            (!!b.fill && polygon.length > 0 && isPointInPolygon(polygon[0], b.points));
    }
    case "Text":
    case "Image": {
      // Contain: all four corners inside, and the loop does not cut across
      // the box. Touch: a corner inside, the loop crossing an edge, or the
      // whole loop drawn inside the box (a small loop on a large image).
      const bounds = blockBounds(b);
      if (!bounds) return false;
      const { min, max } = bounds;
      const outline: Point2D[] = [min, { x: max.x, y: min.y }, max, { x: min.x, y: max.y }, min];
      if (mode === "contain") return outline.every(inside) && !polylineCrossesPolygon(outline, polygon);
      const inBox = (p: Point2D) => p.x >= min.x && p.x <= max.x && p.y >= min.y && p.y <= max.y;
      return outline.some(inside) || polylineCrossesPolygon(outline, polygon) || (polygon.length > 0 && inBox(polygon[0]));
    }
    default:
      return assertNever(b);
  }
}

/** Whether the block is (at least partly) inside a visible rect. */
export function blockVisibleIn(b: Block, view: ContentBounds): boolean {
  const bounds = blockBounds(b);
  return !!bounds && boundsIntersect(bounds, view);
}

function rect(x: number, y: number, w: number, h: number): ContentBounds {
  return {
    min: { x, y },
    max: { x: x + w, y: y + h },
    width: w,
    height: h,
  };
}

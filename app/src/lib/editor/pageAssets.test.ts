import { describe, expect, it } from "vitest";
import type { Block, Page } from "#lib/tauri/bindings.ts";
import { pageAssetIds, revisionsOf } from "./pageAssets.ts";

const image = (id: string, asset: string) =>
  ({ type: "Image", id, asset, x: 0, y: 0, width: 1, height: 1 }) as unknown as Block;
const stroke = (id: string) => ({ type: "Stroke", id, points: [] }) as unknown as Block;
const text = (id: string) => ({ type: "Text", id, text: "hi" }) as unknown as Block;

function page(blocksPerLayer: Block[][], background: string | null = null): Page {
  return {
    background_asset: background,
    layers: blocksPerLayer.map((blocks, i) => ({ id: `layer-${i}`, blocks, visible: true })),
  } as unknown as Page;
}

describe("pageAssetIds", () => {
  it("lists the background, then each image once, across layers", () => {
    const p = page(
      [[image("a", "A"), stroke("s"), image("b", "B")], [image("c", "A"), text("t")]],
      "BG",
    );
    expect(pageAssetIds(p)).toEqual(["BG", "A", "B"]);
  });

  it("ignores strokes and text, and a page with no attachments has none", () => {
    expect(pageAssetIds(page([[stroke("s"), text("t")]]))).toEqual([]);
    expect(pageAssetIds(page([[]], null))).toEqual([]);
  });

  it("returns the same array for the same page while its blocks are unchanged", () => {
    const p = page([[image("a", "A")]], "BG");
    const first = pageAssetIds(p);
    expect(pageAssetIds(p)).toBe(first);
  });

  it("recomputes when the background changes, on the same page object", () => {
    const p = page([[]], "BG");
    expect(pageAssetIds(p)).toEqual(["BG"]);
    (p as { background_asset: string | null }).background_asset = "BG2";
    expect(pageAssetIds(p)).toEqual(["BG2"]);
  });

  it("recomputes when a layer gets a new blocks array, on the same page object", () => {
    const p = page([[image("a", "A")]]);
    const first = pageAssetIds(p);
    expect(first).toEqual(["A"]);

    const layers = p.layers as unknown as { blocks: Block[] }[];
    layers[0] = { ...layers[0], blocks: [image("a", "A"), image("b", "B")] };

    expect(pageAssetIds(p)).toEqual(["A", "B"]);
    expect(pageAssetIds(p)).not.toBe(first);
  });
});

describe("revisionsOf", () => {
  it("leaves a page's revisions alone when an unrelated attachment is bumped", () => {
    const revs = new Map<string, number>();
    const revision = (id: string) => revs.get(id) ?? 0;
    const mine = page([[image("i", "MINE")]]);
    const other = page([[image("j", "OTHER")]]);

    const before = revisionsOf(pageAssetIds(mine), revision);
    revs.set("OTHER", 3);

    expect(revisionsOf(pageAssetIds(mine), revision)).toEqual(before);
    expect(revisionsOf(pageAssetIds(other), revision)).toEqual([3]);

    revs.set("MINE", 1);
    expect(revisionsOf(pageAssetIds(mine), revision)).toEqual([1]);
  });
});

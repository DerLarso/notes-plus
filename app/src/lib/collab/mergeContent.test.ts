import { describe, expect, it } from "vitest";
import type { Block, Layer, Page } from "#lib/tauri/bindings.ts";
import { applyLayerDiff } from "#lib/state/layerDiff.ts";
import { mergeNotePages } from "./mergeContent";

function stroke(id: string): Block {
  return {
    type: "Stroke",
    id,
    points: [{ x: 0, y: 0, pressure: 1 }],
    color: "#000000",
    thickness: 1,
    opacity: 1,
  };
}

function layer(id: string, blocks: Block[], extra: Partial<Layer> = {}): Layer {
  return { id, blocks, visible: true, locked: false, name: id, ...extra };
}

function page(id: string, layers: Layer[], extra: Partial<Page> = {}): Page {
  return {
    id,
    layers,
    width: 100,
    height: 100,
    pattern: null,
    pattern_scale: 1,
    background_color: "#ffffff",
    pattern_color: "#000000",
    name: id,
    background_asset: null,
    regions: [],
    section: null,
    ...extra,
  };
}

/** What a snapshot from the backend looks like: equal values, new objects. */
function remote(pages: Page[]): Page[] {
  return JSON.parse(JSON.stringify(pages)) as Page[];
}

const ids = (blocks: readonly Block[]) => blocks.map((b) => b.id);

describe("mergeNotePages", () => {
  it("keeps every object when the snapshot says the same", () => {
    const local = [page("p1", [layer("l1", [stroke("a"), stroke("b")])])];
    const merged = mergeNotePages(local, remote(local));

    expect(merged.pagesChanged).toBe(false);
    expect(merged.layers).toEqual([]);
    expect(merged.pages[0]).toBe(local[0]);
  });

  it("does not count key order as a change", () => {
    const local = [page("p1", [layer("l1", [stroke("a")])], { section: { id: "s", name: "Maths" } })];
    const reordered = local.map((p) => Object.fromEntries(Object.entries(p).reverse()) as Page);
    const merged = mergeNotePages(local, reordered);

    expect(merged.pagesChanged).toBe(false);
    expect(merged.pages[0]).toBe(local[0]);
  });

  it("adds a remote stroke to the layer, keeping the local stroke objects", () => {
    const a = stroke("a");
    const b = stroke("b");
    const local = [page("p1", [layer("l1", [a, b])])];
    const merged = mergeNotePages(local, remote([page("p1", [layer("l1", [stroke("a"), stroke("b"), stroke("c")])])]));

    expect(merged.pagesChanged).toBe(false);
    expect(merged.pages[0]).toBe(local[0]);
    expect(merged.layers).toHaveLength(1);

    const [update] = merged.layers;
    expect(update.layer).toBe(local[0].layers[0]);
    expect(ids(update.blocks)).toEqual(["a", "b", "c"]);
    expect(update.blocks[0]).toBe(a);
    expect(update.blocks[1]).toBe(b);
    expect(update.diff.added.map((x) => x.id)).toEqual(["c"]);
    expect(update.diff.removed).toEqual([]);
  });

  it("applies the reported diff to the old blocks to get the merged blocks", () => {
    const local = [page("p1", [layer("l1", [stroke("a"), stroke("b"), stroke("c")])])];
    const merged = mergeNotePages(local, remote([page("p1", [layer("l1", [stroke("a"), stroke("c")])])]));
    const [update] = merged.layers;

    expect(update.diff.removed).toEqual(["b"]);
    expect(ids(applyLayerDiff(local[0].layers[0].blocks, update.diff))).toEqual(ids(update.blocks));
  });

  it("removes a remote erase and keeps the other blocks' objects", () => {
    const a = stroke("a");
    const c = stroke("c");
    const local = [page("p1", [layer("l1", [a, stroke("b"), c])])];
    const merged = mergeNotePages(local, remote([page("p1", [layer("l1", [stroke("a"), stroke("c")])])]));
    const [update] = merged.layers;

    expect(ids(update.blocks)).toEqual(["a", "c"]);
    expect(update.blocks[0]).toBe(a);
    expect(update.blocks[1]).toBe(c);
  });

  it("replaces only the page whose settings changed", () => {
    const b = stroke("b");
    const local = [page("p1", [layer("l1", [stroke("a")])]), page("p2", [layer("l2", [b])])];
    const merged = mergeNotePages(
      local,
      remote([local[0], page("p2", [layer("l2", [stroke("b")])], { name: "Renamed" })]),
    );

    expect(merged.pagesChanged).toBe(true);
    expect(merged.pages[0]).toBe(local[0]);
    expect(merged.pages[1]).not.toBe(local[1]);
    expect(merged.pages[1].name).toBe("Renamed");
    expect(merged.pages[1].layers[0].blocks[0]).toBe(b);
    expect(merged.pages[1].layers[0].blocks).toBe(local[1].layers[0].blocks);
    expect(merged.layers).toEqual([]);
  });

  it("adds a page without copying the others", () => {
    const local = [page("p1", [layer("l1", [stroke("a")])])];
    const merged = mergeNotePages(local, remote([...local, page("p2", [layer("l2", [stroke("x")])])]));

    expect(merged.pagesChanged).toBe(true);
    expect(merged.pages.map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(merged.pages[0]).toBe(local[0]);
  });

  it("reorders pages by moving their objects", () => {
    const local = [page("p1", [layer("l1", [])]), page("p2", [layer("l2", [])])];
    const merged = mergeNotePages(local, remote([local[1], local[0]]));

    expect(merged.pagesChanged).toBe(true);
    expect(merged.pages[0]).toBe(local[1]);
    expect(merged.pages[1]).toBe(local[0]);
  });

  it("keeps the block objects when a layer's visibility changes", () => {
    const a = stroke("a");
    const local = [page("p1", [layer("l1", [a])])];
    const merged = mergeNotePages(local, remote([page("p1", [layer("l1", [stroke("a")], { visible: false })])]));

    expect(merged.pagesChanged).toBe(true);
    expect(merged.pages[0]).not.toBe(local[0]);
    expect(merged.pages[0].layers[0].visible).toBe(false);
    expect(merged.pages[0].layers[0].blocks[0]).toBe(a);
    expect(merged.pages[0].layers[0].blocks).toBe(local[0].layers[0].blocks);
    expect(merged.layers).toEqual([]);
  });

  it("reports a block that moves to another page on both pages", () => {
    const a = stroke("a");
    const local = [page("p1", [layer("l1", [a])]), page("p2", [layer("l2", [])])];
    const merged = mergeNotePages(local, remote([page("p1", [layer("l1", [])]), page("p2", [layer("l2", [stroke("a")])])]));

    expect(merged.pagesChanged).toBe(false);
    expect(merged.layers.map((u) => u.layer.id).sort()).toEqual(["l1", "l2"]);
    const onP2 = merged.layers.find((u) => u.layer.id === "l2");
    expect(onP2?.blocks[0]).toBe(a);
  });

  it("does not change the local pages it is given", () => {
    const local = [page("p1", [layer("l1", [stroke("a")])])];
    const before = structuredClone(local);
    mergeNotePages(local, remote([page("p1", [layer("l1", [stroke("b")])])]));

    expect(local).toEqual(before);
  });
});

describe("mergeNotePages with changes not sent to the session yet", () => {
  it("keeps a block added here that the snapshot does not have yet", () => {
    const local = [page("p1", [layer("l1", [stroke("a"), stroke("b")])])];
    const merged = mergeNotePages(local, remote([page("p1", [layer("l1", [stroke("a")])])]), {
      pendingBlocks: new Set(["b"]),
    });

    expect(merged.layers).toEqual([]);
    expect(merged.pages[0].layers[0].blocks).toBe(local[0].layers[0].blocks);
  });

  it("does not bring back a block removed here that the snapshot still has", () => {
    const local = [page("p1", [layer("l1", [stroke("a")])])];
    const merged = mergeNotePages(local, remote([page("p1", [layer("l1", [stroke("a"), stroke("b")])])]), {
      pendingBlocks: new Set(["b"]),
    });

    expect(merged.layers).toEqual([]);
    expect(ids(merged.pages[0].layers[0].blocks)).toEqual(["a"]);
  });

  it("keeps a page added here that the snapshot does not have yet", () => {
    const local = [page("p1", []), page("p2", [])];
    const merged = mergeNotePages(local, remote([page("p1", [])]), { pendingPages: new Set(["p2"]) });

    expect(merged.pages.map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(merged.pages[1]).toBe(local[1]);
    expect(merged.pagesChanged).toBe(false);
  });

  it("does not bring back a page deleted here that the snapshot still has", () => {
    const local = [page("p1", [])];
    const merged = mergeNotePages(local, remote([page("p1", []), page("p2", [])]), { pendingPages: new Set(["p2"]) });

    expect(merged.pages.map((p) => p.id)).toEqual(["p1"]);
    expect(merged.pagesChanged).toBe(false);
  });

  it("keeps the settings of a page changed here and not sent yet", () => {
    const local = [page("p1", [layer("l1", [])], { name: "Renamed here" })];
    const merged = mergeNotePages(
      local,
      remote([page("p1", [layer("l1", [])], { name: "Old name" })]),
      { pendingPages: new Set(["p1"]) },
    );

    expect(merged.pages[0]).toBe(local[0]);
    expect(merged.pagesChanged).toBe(false);
  });

  it("still takes remote strokes on a page changed here and not sent yet", () => {
    const local = [page("p1", [layer("l1", [stroke("a")])], { name: "Renamed here" })];
    const merged = mergeNotePages(
      local,
      remote([page("p1", [layer("l1", [stroke("a"), stroke("r")])], { name: "Old name" })]),
      { pendingPages: new Set(["p1"]) },
    );

    expect(merged.pages[0]).toBe(local[0]);
    expect(ids(merged.layers[0].blocks)).toEqual(["a", "r"]);
  });

  it("reads block ids through the plain accessor it is given", () => {
    const local = [page("p1", [layer("l1", [stroke("a")])])];
    let reads = 0;
    mergeNotePages(local, remote(local), {
      plain: (blocks) => {
        reads++;
        return blocks;
      },
    });

    expect(reads).toBeGreaterThan(0);
  });
});

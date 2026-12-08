import { describe, expect, it } from "vitest";
import type { Block, Layer, Page } from "#lib/tauri/bindings.ts";
import { canonical, droppedPageIds, pageIndexFor, rebasePages, sameValue } from "./pageDiff";

const stroke = (id: string) =>
  ({ type: "Stroke", id, points: [], color: "#000000", thickness: 1, opacity: 1 }) as Block;
const layer = (id: string, blocks: Block[] = [], extra: Partial<Layer> = {}): Layer => ({
  id,
  blocks,
  visible: true,
  locked: false,
  name: id,
  ...extra,
});
const page = (id: string, layers: Layer[] = [layer(`${id}-l1`)], extra: Partial<Page> = {}): Page => ({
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
});
const ids = (items: { id: string }[]) => items.map((x) => x.id);

describe("rebasePages", () => {
  it("is the step's own list when nothing else changed", () => {
    const [p1, p2, p3] = [page("p1"), page("p2"), page("p3")];
    const after = [p1, p2, p3];
    expect(ids(rebasePages(after, after, [p1, p2]))).toEqual(["p1", "p2"]);
  });

  it("keeps a page another window added since, when the step's page is undone", () => {
    const [p1, p2, p3, px] = [page("p1"), page("p2"), page("p3"), page("px")];
    expect(ids(rebasePages([p1, p2, p3, px], [p1, p2, p3], [p1, p2]))).toEqual(["p1", "p2", "px"]);
  });

  it("brings back a deleted page where it was, keeping a page added since", () => {
    const [p1, p2, p3, px] = [page("p1"), page("p2"), page("p3"), page("px")];
    expect(ids(rebasePages([p1, p3, px], [p1, p3], [p1, p2, p3]))).toEqual(["p1", "p2", "p3", "px"]);
  });

  it("does not bring back a page another window deleted", () => {
    const p1 = page("p1");
    const from = [p1, page("p2", [layer("l", [], { name: "a" })], { name: "a" })];
    const to = [p1, page("p2", [layer("l", [], { name: "b" })], { name: "b" })];
    expect(ids(rebasePages([p1], from, to))).toEqual(["p1"]);
  });

  it("moves pages by id and keeps the place of a page another window placed", () => {
    const [a, b, c, x] = [page("a"), page("b"), page("c"), page("x")];
    expect(ids(rebasePages([a, x, b, c], [a, b, c], [c, a, b]))).toEqual(["c", "x", "a", "b"]);
  });

  it("applies a page's settings the step changed and keeps its layers' blocks", () => {
    const s1 = stroke("s1");
    const peer = stroke("peer");
    const from = [page("p1", [layer("l1", [s1])], { name: "Old" })];
    const to = [page("p1", [layer("l1", [s1])], { name: "New" })];
    const current = [page("p1", [layer("l1", [s1, peer])], { name: "Old" })];

    const [p] = rebasePages(current, from, to);
    expect(p.name).toBe("New");
    expect(ids(p.layers[0].blocks)).toEqual(["s1", "peer"]);
  });

  it("keeps the layers another window added to a page the step changed", () => {
    const l1 = layer("l1");
    const l2 = layer("l2");
    const from = [page("p1", [l1, l2])];
    const to = [page("p1", [l1])];
    const current = [page("p1", [l1, l2, layer("lp")])];

    const [p] = rebasePages(current, from, to);
    expect(ids(p.layers)).toEqual(["l1", "lp"]);
  });

  it("keeps the page object of a page the step did not change", () => {
    const [p1, p2] = [page("p1"), page("p2")];
    const result = rebasePages([p1, p2, page("px")], [p1, p2], [p1, p2]);
    expect(result[0]).toBe(p1);
    expect(result[1]).toBe(p2);
  });
});

describe("pageIndexFor", () => {
  it("finds the page by id after the list changed", () => {
    expect(pageIndexFor([page("p2"), page("p1")], "p1", 0)).toBe(1);
  });

  it("falls back to the index, clamped, when the page is gone", () => {
    expect(pageIndexFor([page("p1")], "p9", 3)).toBe(0);
    expect(pageIndexFor([page("p1"), page("p2")], "p9", 1)).toBe(1);
  });
});

describe("droppedPageIds", () => {
  it("lists the pages the second list no longer has", () => {
    expect(droppedPageIds([page("p1"), page("p2")], [page("p1")])).toEqual(["p2"]);
    expect(droppedPageIds([page("p1")], [page("p1"), page("p2")])).toEqual([]);
  });
});

describe("canonical", () => {
  it("does not count key order or undefined fields", () => {
    expect(sameValue({ a: 1, b: { c: 2 } }, { b: { c: 2 }, a: 1, d: undefined })).toBe(true);
    expect(canonical({ a: 1 })).not.toBe(canonical({ a: 2 }));
  });
});

import { describe, expect, it } from "vitest";
import type { Layer } from "#lib/tauri/bindings.ts";
import { resolveActiveLayer, withActiveLayer } from "./activeLayer";

const bg = { id: "bg", kind: "pattern" } as Layer;
const pdf = { id: "pdf", kind: "pdf" } as Layer;
const a = { id: "a" } as Layer;
const b = { id: "b", kind: "content" } as Layer;
const layers = [bg, pdf, a, b];

describe("resolveActiveLayer", () => {
  it("shows the chosen drawing layer", () => {
    expect(resolveActiveLayer(layers, "b")).toBe(3);
    expect(resolveActiveLayer(layers, "a")).toBe(2);
  });

  it("never shows a pattern or PDF layer, even if chosen", () => {
    expect(resolveActiveLayer(layers, "bg")).toBe(2);
    expect(resolveActiveLayer(layers, "pdf")).toBe(2);
  });

  it("falls back to the first drawing layer for no choice or a gone one", () => {
    expect(resolveActiveLayer(layers, undefined)).toBe(2);
    expect(resolveActiveLayer(layers, "removed")).toBe(2);
  });

  it("is 0 when the page has no drawing layer", () => {
    expect(resolveActiveLayer([bg, pdf], undefined)).toBe(0);
    expect(resolveActiveLayer([], "a")).toBe(0);
  });

  it("follows the id when layers before it are reordered", () => {
    expect(resolveActiveLayer([bg, pdf, b, a], "a")).toBe(3);
  });
});

describe("withActiveLayer", () => {
  const pages = [
    { id: "p0", layers: [bg, a, b] },
    { id: "p1", layers: [bg, pdf, a] },
  ];

  it("sets the entry for the page and keeps the others", () => {
    const next = withActiveLayer({ p1: "a" }, "p0", "b", pages);
    expect(next).toEqual({ p0: "b", p1: "a" });
  });

  it("returns a new object and leaves the input alone", () => {
    const map = { p1: "a" };
    const next = withActiveLayer(map, "p0", "b", pages);
    expect(next).not.toBe(map);
    expect(map).toEqual({ p1: "a" });
  });

  it("drops entries for pages that are gone", () => {
    expect(withActiveLayer({ gone: "x", p1: "a" }, "p0", "b", pages)).toEqual({ p0: "b", p1: "a" });
  });

  it("drops entries for layers that are gone or not drawing layers", () => {
    expect(withActiveLayer({ p1: "pdf" }, "p0", "b", pages)).toEqual({ p0: "b" });
    expect(withActiveLayer({ p1: "b" }, "p0", "b", pages)).toEqual({ p0: "b" });
  });

  it("does not store a choice that is not a drawing layer of the page", () => {
    expect(withActiveLayer({}, "p0", "bg", pages)).toEqual({});
  });
});

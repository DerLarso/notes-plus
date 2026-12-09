import { describe, expect, it, vi } from "vitest";

// The revision store uses runes, which the node test config does not compile,
// so it is replaced here by a plain table.
const revisions = vi.hoisted(() => ({}) as Record<string, number>);

vi.mock("#lib/editor/assetRevisions.svelte.ts", () => ({
  assetRevision: (id: string) => revisions[id] ?? 0,
}));

vi.mock("#lib/platform/index.ts", () => ({
  assets: {
    assetUrl: (session: string, id: string) =>
      id === "web"
        ? `blob:http://localhost/${id}`
        : id === "missing"
          ? ""
          : `rnasset://localhost/${session}/${id}`,
  },
}));

const { sessionAssets, withRevision } = await import("./assets.ts");

describe("sessionAssets", () => {
  it("returns the backend URL unchanged while the attachment was never bumped", () => {
    expect(sessionAssets("s1")("img")).toBe("rnasset://localhost/s1/img");
  });

  it("adds the revision once the attachment has arrived again", () => {
    revisions.img = 2;
    expect(sessionAssets("s1")("img")).toBe("rnasset://localhost/s1/img?r=2");
    delete revisions.img;
  });

  it("never adds a query to a blob URL (web)", () => {
    revisions.web = 1;
    expect(sessionAssets("s1")("web")).toBe("blob:http://localhost/web");
    delete revisions.web;
  });

  it("keeps an empty URL empty", () => {
    revisions.missing = 1;
    expect(sessionAssets("s1")("missing")).toBe("");
    delete revisions.missing;
  });
});

describe("withRevision", () => {
  it("adds the query to the Windows and Android forms of the backend URL", () => {
    expect(withRevision("http://rnasset.localhost/s/i", 1)).toBe("http://rnasset.localhost/s/i?r=1");
    expect(withRevision("https://rnasset.localhost/s/i", 2)).toBe("https://rnasset.localhost/s/i?r=2");
  });

  it("leaves other URLs alone", () => {
    expect(withRevision("https://example.com/a.png", 3)).toBe("https://example.com/a.png");
  });
});

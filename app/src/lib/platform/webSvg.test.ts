import { describe, expect, it } from "vitest";
import {
  cleanSvgTree,
  sanitizeSvg,
  SVG_NS,
  type SvgAttr,
  type SvgDom,
  type SvgElement,
} from "./webSvg";

/*
 * Vitest runs in node, which has no DOM, so the cleaning is tested over a small
 * tree that implements the `SvgElement` view it reads. The browser parser is
 * not exercised here (see `browserSvgDom`).
 */

const XLINK = "http://www.w3.org/1999/xlink";
const XML = "http://www.w3.org/XML/1998/namespace";

class Attr implements SvgAttr {
  readonly localName: string;
  constructor(
    readonly name: string,
    public value: string,
    readonly namespaceURI: string | null = null,
  ) {
    this.localName = name.includes(":") ? name.slice(name.indexOf(":") + 1) : name;
  }
}

class El implements SvgElement {
  children: El[] = [];
  attributes: Attr[];
  textContent: string | null = null;
  parent: El | null = null;
  constructor(
    readonly localName: string,
    readonly namespaceURI: string | null = SVG_NS,
    attrs: Attr[] = [],
    kids: El[] = [],
  ) {
    this.attributes = attrs;
    for (const kid of kids) {
      kid.parent = this;
      this.children.push(kid);
    }
  }
  remove() {
    if (!this.parent) return;
    this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }
  removeAttributeNode(attr: SvgAttr) {
    this.attributes = this.attributes.filter((a) => a !== attr);
    return attr;
  }
}

const a = (name: string, value: string, ns: string | null = null) => new Attr(name, value, ns);
const el = (name: string, attrs: Attr[] = [], kids: El[] = []) => new El(name, SVG_NS, attrs, kids);
const svg = (...kids: El[]) => el("svg", [], kids);
const withText = (node: El, text: string) => {
  node.textContent = text;
  return node;
};

/** Markup of the tree, for exact comparisons. */
function show(node: SvgElement): string {
  const attrs = Array.from(node.attributes)
    .map((at) => ` ${at.name}="${at.value}"`)
    .join("");
  const kids = Array.from(node.children).map(show).join("");
  return `<${node.localName}${attrs}>${node.textContent ?? ""}${kids}</${node.localName}>`;
}

/** The cleaned `<svg>` holding `kids`, as markup. */
function cleaned(...kids: El[]): string {
  const root = cleanSvgTree(svg(...kids));
  if (!root) throw new Error("expected an svg root");
  return show(root);
}

describe("cleanSvgTree: elements", () => {
  it("drops script, foreignObject, embedded documents and animations with everything inside them", () => {
    const out = cleaned(
      withText(el("script"), "alert(1)"),
      el("foreignObject", [], [el("div")]),
      el("iframe"),
      el("object"),
      el("embed"),
      el("animate", [a("attributeName", "href")]),
      el("set", [a("attributeName", "href"), a("to", "javascript:alert(1)")]),
      el("rect", [a("width", "5")]),
    );
    expect(out).toBe(`<svg><rect width="5"></rect></svg>`);
  });

  it("keeps the drawing elements it is given", () => {
    const out = cleaned(el("g", [], [el("path", [a("d", "M0 0L1 1")]), el("text", [], [])]));
    expect(out).toBe(`<svg><g><path d="M0 0L1 1"></path><text></text></g></svg>`);
  });

  it("drops event handler attributes in any case", () => {
    const out = cleaned(el("rect", [a("onload", "x()"), a("onClick", "y()"), a("width", "5")]));
    expect(out).toBe(`<svg><rect width="5"></rect></svg>`);
  });

  it("cleans the root svg element's own attributes, not only its children's", () => {
    const root = cleanSvgTree(
      el("svg", [a("onload", "x()"), a("style", "fill: url(http://x/y)"), a("width", "9")]),
    );
    expect(show(root!)).toBe(`<svg style="fill: none" width="9"></svg>`);
  });

  it("drops xml:base, which would change every relative reference", () => {
    const out = cleaned(el("g", [a("xml:base", "https://evil.example/", XML)]));
    expect(out).toBe(`<svg><g></g></svg>`);
  });

  it("drops a script URL hidden in any attribute value", () => {
    const out = cleaned(el("text", [a("values", "1;java\tscript:alert(1)")]));
    expect(out).toBe(`<svg><text></text></svg>`);
  });
});

describe("cleanSvgTree: links", () => {
  it("keeps same-document fragments on use and image", () => {
    expect(cleaned(el("use", [a("href", "#shape")]))).toBe(`<svg><use href="#shape"></use></svg>`);
    expect(cleaned(el("use", [a("xlink:href", "#shape", XLINK)]))).toBe(
      `<svg><use xlink:href="#shape"></use></svg>`,
    );
  });

  it("drops external and script links on use, a and image", () => {
    const out = cleaned(
      el("use", [a("href", "https://evil.example/x.svg#a")]),
      el("a", [a("xlink:href", "javascript:alert(1)", XLINK)]),
      el("a", [a("href", " java\tscript:alert(1)")]),
      el("image", [a("href", "https://evil.example/p.png")]),
    );
    expect(out).toBe(
      `<svg><use></use><a></a><a></a><image></image></svg>`,
    );
  });

  it("keeps raster data URLs on image, and nothing else", () => {
    expect(cleaned(el("image", [a("href", "data:image/png;base64,iVBORw0KGgo=")]))).toBe(
      `<svg><image href="data:image/png;base64,iVBORw0KGgo="></image></svg>`,
    );
    expect(cleaned(el("image", [a("href", "data:image/svg+xml;base64,PHN2Zy8+")]))).toBe(
      `<svg><image></image></svg>`,
    );
    expect(cleaned(el("image", [a("xlink:href", "data:text/html,<script>", XLINK)]))).toBe(
      `<svg><image></image></svg>`,
    );
    // Only `image` may embed a raster; a data URL on another element is dropped.
    expect(cleaned(el("use", [a("href", "data:image/png;base64,iVBORw0KGgo=")]))).toBe(
      `<svg><use></use></svg>`,
    );
  });
});

describe("cleanSvgTree: CSS", () => {
  it("keeps fragment and raster url() values and replaces external ones", () => {
    expect(cleaned(el("rect", [a("fill", "url(#grad)")]))).toBe(
      `<svg><rect fill="url(#grad)"></rect></svg>`,
    );
    expect(cleaned(el("rect", [a("fill", "url(https://evil.example/p.svg#x)")]))).toBe(
      `<svg><rect fill="none"></rect></svg>`,
    );
    expect(cleaned(el("rect", [a("fill", "url('data:image/svg+xml;base64,AA')")]))).toBe(
      `<svg><rect fill="none"></rect></svg>`,
    );
  });

  it("cleans the style attribute, keeping the other declarations", () => {
    expect(cleaned(el("rect", [a("style", "fill: url('http://x/y'); stroke: red")]))).toBe(
      `<svg><rect style="fill: none; stroke: red"></rect></svg>`,
    );
  });

  it("removes @import and external url() from a style element", () => {
    const style = withText(el("style"), `@import url("http://x/a.css"); .a { fill: url(http://x/b); stroke: url(#g) }`);
    const out = cleaned(style);
    expect(out).not.toContain("http");
    expect(out).toContain("stroke: url(#g)");
    expect(out).toContain("fill: none");
  });

  it("drops a css value it cannot read, rather than leaving a url( it did not clean", () => {
    const out = cleaned(el("rect", [a("fill", `url("a)b")`)]));
    expect(out).toBe(`<svg><rect fill=""></rect></svg>`);
  });
});

describe("cleanSvgTree: root and idempotence", () => {
  it("accepts only an svg element in the SVG namespace", () => {
    expect(cleanSvgTree(el("html"))).toBeNull();
    expect(cleanSvgTree(new El("svg", null))).toBeNull();
    expect(cleanSvgTree(new El("svg", "http://www.w3.org/1999/xhtml"))).toBeNull();
  });

  it("gives the same result when cleaned twice", () => {
    const root = svg(
      withText(el("script"), "x"),
      el("use", [a("href", "https://evil.example/")]),
      el("rect", [a("style", "fill: url(http://x/y)")]),
    );
    const once = show(cleanSvgTree(root)!);
    expect(show(cleanSvgTree(root)!)).toBe(once);
  });
});

describe("sanitizeSvg", () => {
  const encode = (text: string) => new TextEncoder().encode(text);
  const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

  /** A DOM stand-in: "BAD" does not parse, "HTML" is not an SVG root, anything else is a tree with a script. */
  const fakeDom: SvgDom = {
    parse: (text) => {
      if (text === "BAD") return null;
      if (text === "HTML") return el("html");
      return svg(withText(el("script"), "alert(1)"), el("rect", [a("width", "5")]));
    },
    serialise: (root) => show(root),
  };

  it("returns the cleaned markup as UTF-8, with an XML declaration", () => {
    const out = sanitizeSvg(encode("<svg/>"), fakeDom);
    expect(out).not.toBeNull();
    expect(decode(out!)).toBe(
      `<?xml version="1.0" encoding="UTF-8"?>\n<svg><rect width="5"></rect></svg>`,
    );
  });

  it("refuses without a DOM, malformed text, bad UTF-8 and a non-SVG root", () => {
    expect(sanitizeSvg(encode("<svg/>"), null)).toBeNull();
    expect(sanitizeSvg(encode("BAD"), fakeDom)).toBeNull();
    expect(sanitizeSvg(encode("HTML"), fakeDom)).toBeNull();
    expect(sanitizeSvg(new Uint8Array([0xff, 0xfe, 0x3c]), fakeDom)).toBeNull();
  });
});

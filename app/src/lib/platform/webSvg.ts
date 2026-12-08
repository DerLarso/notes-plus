/*
 * Cleans SVG attachments for the web target (`webAssets.ts`).
 *
 * An SVG can carry script, and a `blob:` URL shares the app's origin, so an
 * SVG is kept only as the bytes this module writes back. Those bytes are only
 * ever shown through <img> and canvas, where script cannot run: the cleaning
 * is defence in depth, not the only guard.
 *
 * The policy works on a small structural view of the DOM so that it can be
 * tested without a browser (vitest runs in node). `browserSvgDom` supplies
 * the real parser where one exists.
 */

export const SVG_MIME = "image/svg+xml";
export const SVG_NS = "http://www.w3.org/2000/svg";
const XLINK_NS = "http://www.w3.org/1999/xlink";
const XML_NS = "http://www.w3.org/XML/1998/namespace";

/** Elements dropped with everything inside them: active or external content. */
const REMOVED_ELEMENTS = new Set([
  "script",
  "foreignobject",
  "iframe",
  "object",
  "embed",
  // Animations can rewrite an `href` into a script URL after the cleaning.
  "animate",
  "animatecolor",
  "animatemotion",
  "animatetransform",
  "set",
]);

/** Raster images an `<image>` may embed. Nothing that can carry script. */
const SAFE_IMAGE_DATA_URL = /^data:image\/(png|jpeg|gif|webp|bmp|avif);base64,/i;

export interface SvgAttr {
  readonly name: string;
  readonly localName: string;
  readonly namespaceURI: string | null;
  value: string;
}

/** The subset of `Element` the cleaning uses; a real `Element` satisfies it. */
export interface SvgElement {
  readonly localName: string;
  readonly namespaceURI: string | null;
  readonly children: ArrayLike<SvgElement>;
  readonly attributes: ArrayLike<SvgAttr>;
  textContent: string | null;
  remove(): void;
  removeAttributeNode(attr: SvgAttr): unknown;
}

/** Parses and writes SVG text. `parse` gives the root element, or null when the text is not well-formed SVG. */
export interface SvgDom {
  parse(text: string): SvgElement | null;
  serialise(root: SvgElement): string;
}

/** Cleans a parsed SVG in place. Returns `root`, or null when it is not an SVG root. */
export function cleanSvgTree(root: SvgElement): SvgElement | null {
  if (root.localName !== "svg" || root.namespaceURI !== SVG_NS) return null;
  // The root's own attributes count too: `<svg onload>` is the first thing a browser would run.
  for (const el of [root, ...descendants(root)]) {
    if (REMOVED_ELEMENTS.has(el.localName.toLowerCase())) {
      el.remove();
      continue;
    }
    if (el.localName.toLowerCase() === "style") {
      el.textContent = cleanCss(el.textContent ?? "");
    }
    for (const attr of Array.from(el.attributes)) {
      if (!keepAttribute(el, attr)) {
        el.removeAttributeNode(attr);
        continue;
      }
      if (isHrefAttr(attr)) continue;
      if (attr.localName.toLowerCase() === "style" || /url\s*\(/i.test(attr.value)) {
        attr.value = cleanCss(attr.value);
      }
    }
  }
  return root;
}

/**
 * The cleaned file, as UTF-8 bytes, or null when `bytes` is not an SVG that
 * `dom` can read (bad UTF-8, not well-formed, or not an `svg` root).
 */
export function sanitizeSvg(bytes: Uint8Array, dom: SvgDom | null = browserSvgDom()): Uint8Array | null {
  if (!dom) return null;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  const root = dom.parse(text);
  const clean = root && cleanSvgTree(root);
  if (!clean) return null;
  return new TextEncoder().encode(`<?xml version="1.0" encoding="UTF-8"?>\n${dom.serialise(clean)}`);
}

/** The real parser, or null where there is no DOM (node, tests). */
export function browserSvgDom(): SvgDom | null {
  if (typeof DOMParser === "undefined" || typeof XMLSerializer === "undefined") return null;
  return {
    parse(text) {
      const doc = new DOMParser().parseFromString(text, SVG_MIME);
      // A malformed document is returned with a <parsererror> element, not thrown.
      if (doc.getElementsByTagNameNS("*", "parsererror").length > 0) return null;
      return (doc.documentElement as SvgElement | null) ?? null;
    },
    serialise: (root) => new XMLSerializer().serializeToString(root as unknown as Element),
  };
}

function* descendants(el: SvgElement): Generator<SvgElement> {
  // Snapshot first: the cleaning removes elements as it goes.
  const kids = Array.from(el.children);
  for (const child of kids) {
    yield child;
    yield* descendants(child);
  }
}

function isHrefAttr(attr: SvgAttr): boolean {
  return attr.localName === "href" && (attr.namespaceURI === null || attr.namespaceURI === XLINK_NS);
}

function keepAttribute(el: SvgElement, attr: SvgAttr): boolean {
  const name = attr.localName.toLowerCase();
  // Event handlers, in any namespace.
  if (name.startsWith("on")) return false;
  // `xml:base` would change what every relative reference means.
  if (attr.namespaceURI === XML_NS && name === "base") return false;
  if (isHrefAttr(attr)) return isSafeHref(attr.value, el.localName);
  // A script URL can sit in any attribute value (a `values` list, say).
  if (/javascript:/i.test(compact(attr.value))) return false;
  return true;
}

/**
 * Same-document fragments only, plus raster data URLs for `<image>`. Other
 * links would be fetched by the image, and a `data:` link can carry script.
 */
function isSafeHref(value: string, element: string): boolean {
  const trimmed = value.trim();
  if (trimmed.startsWith("#")) return true;
  return element.toLowerCase() === "image" && SAFE_IMAGE_DATA_URL.test(compact(trimmed));
}

/**
 * Browsers ignore spaces and control characters inside a URL scheme, so
 * `java\tscript:` is `javascript:`. Check the value with them removed.
 */
function compact(value: string): string {
  return value.replace(/[\x00-\x20\x7f-\x9f]/g, "");
}

/**
 * CSS may load a URL (`url(...)`) or import another sheet. Only fragments and
 * raster data URLs survive; any other `url(` is replaced with `none`. If one is
 * left in a shape the replacement cannot match, the whole sheet is dropped.
 */
function cleanCss(css: string): string {
  const withoutImports = css.replace(/@import\b[^;]*;?/gi, "");
  // Every `url(` must be one the pattern reads; a form it cannot read is dropped whole.
  const readable = /url\s*\(\s*(['"]?)([^'")]*)\1\s*\)/gi;
  let read = 0;
  const cleaned = withoutImports.replace(readable, (whole, _quote: string, target: string) => {
    read += 1;
    return isSafeCssUrl(target) ? whole : "none";
  });
  const urlCount = withoutImports.match(/url\s*\(/gi)?.length ?? 0;
  if (read !== urlCount || /javascript:/i.test(compact(cleaned))) return "";
  return cleaned;
}

function isSafeCssUrl(target: string): boolean {
  const trimmed = target.trim();
  return trimmed.startsWith("#") || SAFE_IMAGE_DATA_URL.test(compact(trimmed));
}

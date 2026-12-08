/*
 * What a file dropped on the web page is, mirroring `handle_drag_drop.rs` on
 * desktop: `.rnpf` notes open as notebooks, images and PDFs go into the open
 * note, and anything else is left alone. Classified by extension first, as
 * desktop does; the browser's type is the fallback for a file with no
 * usable extension.
 */

export type DropKind = "notebook" | "attachment" | "other";

export interface DropClass {
  kind: DropKind;
  /** The type an attachment is handed on with (empty for other kinds). */
  mime: string;
}

// A Map, not an object: `x.constructor` must not find `Object.prototype`.
const ATTACHMENT_MIME_BY_EXTENSION = new Map<string, string>([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
  ["bmp", "image/bmp"],
  ["svg", "image/svg+xml"],
  ["pdf", "application/pdf"],
]);

const ATTACHMENT_MIMES = new Set(ATTACHMENT_MIME_BY_EXTENSION.values());

export function classifyDroppedFile(name: string, type: string): DropClass {
  const dot = name.lastIndexOf(".");
  // A name that starts with a dot has no extension, as on desktop (`.png` is not a png).
  const extension = dot <= 0 ? "" : name.slice(dot + 1).toLowerCase();
  if (extension === "rnpf") return { kind: "notebook", mime: "" };
  const byExtension = ATTACHMENT_MIME_BY_EXTENSION.get(extension);
  if (byExtension) return { kind: "attachment", mime: byExtension };
  const byType = type.toLowerCase();
  if (ATTACHMENT_MIMES.has(byType)) return { kind: "attachment", mime: byType };
  return { kind: "other", mime: "" };
}

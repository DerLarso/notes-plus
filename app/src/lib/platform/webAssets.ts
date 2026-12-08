/*
 * Per-tab attachment session store for the web target (`TARGET=web`).
 *
 * Mirrors `app/src-tauri/src/assets.rs`: each open tab owns a session UUID
 * whose attachments are served synchronously via `blob:` object URLs and
 * revoked when the tab closes.
 */

import { sanitizeSvg, SVG_MIME } from "./webSvg";

export interface ObjectUrlApi {
  createObjectURL(blob: Blob): string;
  revokeObjectURL(url: string): void;
}

interface StoredAsset {
  mime: string;
  bytes: Uint8Array;
  url: string;
  dirty: boolean;
}

const VALID_ID = /^[A-Za-z0-9-]{1,64}$/;

/*
 * Only raster types are served back to the browser. Attachments come from
 * `.rnpf` files that may be untrusted, and a `blob:` URL shares the app's
 * origin: HTML or SVG (which can carry script) served under its own type
 * could run code with the app's storage access. SVG is the exception: it is
 * served only as the cleaned bytes from `webSvg.ts`; a file that fails
 * cleaning is stored as an opaque download.
 */
const SAFE_ASSET_MIMES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"]);
const OPAQUE_MIME = "application/octet-stream";

export function isValidAssetId(id: string): boolean {
  return VALID_ID.test(id);
}

export function safeAssetMime(mime: string): string {
  return SAFE_ASSET_MIMES.has(mime) ? mime : OPAQUE_MIME;
}

/** Cleans SVG bytes, or null when they are not an SVG that can be cleaned. */
export type SvgCleaner = (bytes: Uint8Array) => Uint8Array | null;

export function decodeDataUrl(url: string): { mime: string; bytes: Uint8Array } | null {
  if (!url.startsWith("data:")) return null;
  const comma = url.indexOf(",");
  if (comma === -1) return null;
  const header = url.slice(5, comma);
  if (!header.endsWith(";base64")) return null;
  const mime = header.slice(0, -";base64".length);
  const payload = url.slice(comma + 1);
  try {
    return { mime, bytes: base64ToBytes(payload) };
  } catch {
    return null;
  }
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  // Chunked conversion avoids call-stack limits on large PDFs/images.
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export class WebAssetManager {
  #sessions = new Map<string, Map<string, StoredAsset>>();
  #urls: ObjectUrlApi;
  #cleanSvg: SvgCleaner;

  constructor(urls: ObjectUrlApi = URL, cleanSvg: SvgCleaner = (bytes) => sanitizeSvg(bytes)) {
    this.#urls = urls;
    this.#cleanSvg = cleanSvg;
  }

  /**
   * The type and bytes an attachment is kept and served with. An SVG keeps the
   * cleaned bytes; one that cannot be cleaned keeps its bytes as an opaque download.
   */
  #store(mime: string, bytes: Uint8Array): { mime: string; bytes: Uint8Array<ArrayBuffer> } {
    if (mime === SVG_MIME) {
      const clean = this.#cleanSvg(bytes);
      if (clean) return { mime: SVG_MIME, bytes: new Uint8Array(clean) };
      return { mime: OPAQUE_MIME, bytes: new Uint8Array(bytes) };
    }
    return { mime: safeAssetMime(mime), bytes: new Uint8Array(bytes) };
  }

  createSession(): string {
    const id = crypto.randomUUID();
    this.#sessions.set(id, new Map());
    return id;
  }

  #getOrCreate(session: string): Map<string, StoredAsset> {
    let map = this.#sessions.get(session);
    if (!map) {
      map = new Map();
      this.#sessions.set(session, map);
    }
    return map;
  }

  putBytes(session: string, id: string, mime: string, bytes: Uint8Array, dirty = true): boolean {
    if (!isValidAssetId(id)) return false;
    const stored = this.#store(mime, bytes);
    const map = this.#getOrCreate(session);
    const prev = map.get(id);
    if (prev) this.#urls.revokeObjectURL(prev.url);
    const url = this.#urls.createObjectURL(new Blob([stored.bytes], { type: stored.mime }));
    map.set(id, { mime: stored.mime, bytes: stored.bytes, url, dirty });
    return true;
  }

  addDataUrl(session: string, id: string, dataUrl: string): boolean {
    const decoded = decodeDataUrl(dataUrl);
    if (!decoded) return false;
    return this.putBytes(session, id, decoded.mime, decoded.bytes, true);
  }

  copyAssets(from: string, to: string, ids: string[]): boolean {
    const src = this.#sessions.get(from);
    if (!src) return ids.length === 0;
    const entries: Array<[string, StoredAsset]> = [];
    for (const id of ids) {
      if (!isValidAssetId(id)) return false;
      const entry = src.get(id);
      if (!entry) return false;
      entries.push([id, entry]);
    }
    const target = this.#sessions.get(to);
    for (const [id, entry] of entries) {
      // Ids name immutable content, so a copy never replaces an entry the
      // target already has: that would revoke a URL still shown on the page.
      if (target?.has(id)) continue;
      this.putBytes(to, id, entry.mime, entry.bytes, true);
    }
    return true;
  }

  assetUrl(session: string, id: string): string {
    return this.#sessions.get(session)?.get(id)?.url ?? "";
  }

  exportAssetsJson(
    session: string,
    filter?: { onlyDirty?: boolean; onlyIds?: Set<string> },
  ): string {
    const map = this.#sessions.get(session);
    if (!map || map.size === 0) return "{}";
    const out: Record<string, { mime: string; base64: string }> = {};
    for (const [id, entry] of map) {
      if (filter?.onlyDirty && !entry.dirty) continue;
      if (filter?.onlyIds && !filter.onlyIds.has(id)) continue;
      out[id] = { mime: entry.mime, base64: bytesToBase64(entry.bytes) };
    }
    return JSON.stringify(out);
  }

  /**
   * The stored archive now holds the assets in `savedIds` (all, when omitted).
   * An asset left out was dropped from the archive, so it is dirty again: when
   * an undo brings its block back, the next save must write it out again.
   */
  markSaved(session: string, savedIds?: Set<string>): void {
    const map = this.#sessions.get(session);
    if (!map) return;
    for (const [id, entry] of map) {
      entry.dirty = savedIds ? !savedIds.has(id) : false;
    }
  }

  closeSession(session: string): void {
    const map = this.#sessions.get(session);
    if (!map) return;
    for (const entry of map.values()) {
      this.#urls.revokeObjectURL(entry.url);
    }
    this.#sessions.delete(session);
  }
}

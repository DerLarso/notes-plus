import { invalidateInk } from "./scheduler";
import { ByteLru } from "./byteLru";
import { bucketPx, decodeSize, imageSizeFromBytes } from "./decodeSize";

/** What the draw code gets back for an attachment: a decoded <img>, or a bitmap decoded smaller. */
export type ImageLike = HTMLImageElement | ImageBitmap;

/*
 * Where the draw code gets its images. The full-size cache below is the
 * default: the live editor, export and presenter draw from it. Thumbnails
 * pass `sizedImages(px)` instead, which holds bitmaps decoded at about the
 * size they are drawn at (see the second half of this file).
 */
export interface ImageSet {
  /** Starts loading `src` if needed; resolves once it is ready (or failed). */
  load(src: string | undefined): Promise<unknown>;
  /** The decoded image if it is ready, else `undefined`. */
  get(src: string | undefined): ImageLike | undefined;
}

/*
 * Decoded <img> elements for note assets, keyed by their URL: the same
 * asset id has a different URL in every note's session (and a data URL in
 * export), and a URL's data never changes, so entries never go stale.
 *
 * A decoded slide is width × height × 4 bytes (about 6 MB for a 1700 × 960
 * render), so the cache keeps only the most recently used ones. Evicting is
 * cheap: the image is reloaded from its URL (served from the note's file)
 * when it is needed again. Map order is insertion order, so re-inserting on
 * use keeps the least recently used entry first.
 */

const images = new Map<string, HTMLImageElement>();
const LIMIT = 48;

function touch(src: string, img: HTMLImageElement) {
  images.delete(src);
  images.set(src, img);
}

/**
 * Returns the decoded image if it is ready, otherwise starts loading it and
 * returns `undefined`. A redraw is requested once it finishes.
 */
export function getImage(src: string | undefined): HTMLImageElement | undefined {
  if (!src) return undefined;

  let img = images.get(src);
  if (img) {
    touch(src, img);
  } else {
    while (images.size >= LIMIT) images.delete(images.keys().next().value!);
    img = new Image();
    // Served from another origin (the rnasset scheme); without CORS the
    // canvases drawing it could no longer be exported.
    img.crossOrigin = "anonymous";
    img.onload = () => invalidateInk();
    // Evict failed loads so a transient error does not stick forever.
    img.onerror = () => {
      if (images.get(src) === img) images.delete(src);
    };
    img.src = src;
    images.set(src, img);
  }

  return img.complete && img.naturalWidth > 0 ? img : undefined;
}

/** Resolves once the image is decoded, for one-off renders like export. */
export async function loadImage(src: string | undefined): Promise<HTMLImageElement | undefined> {
  if (!src) return undefined;
  getImage(src);
  const img = images.get(src);
  if (!img) return undefined;
  try {
    await img.decode();
    return img;
  } catch {
    if (images.get(src) === img) images.delete(src);
    return undefined;
  }
}

/** The full-size images, the default `ImageSet`. */
export const FULL_IMAGES: ImageSet = { load: loadImage, get: getImage };

/**
 * `images` for an attachment that is drawn cropped. A crop shows a part of
 * the image at the page's size, so a bitmap decoded to the whole image's
 * drawn size would be blurry there: cropped images always use the full size.
 */
export function imagesFor(images: ImageSet, cropped: boolean): ImageSet {
  return cropped ? FULL_IMAGES : images;
}

/*
 * Bitmaps decoded at a smaller size, for thumbnails. Keyed by the URL and
 * the size bucket, and kept to a byte budget: a 64 MiB cache holds about 60
 * thumbnail-sized photos, and an evicted bitmap is closed at once.
 */

const SIZED_BUDGET = 64 * 1024 * 1024;
/** Enough of a file to read its size from the header (JPEG headers can be long). */
const HEADER_BYTES = 64 * 1024;

const sized = new ByteLru<ImageBitmap>(SIZED_BUDGET, (bitmap) => bitmap.close());
const sizedLoading = new Map<string, Promise<ImageBitmap | undefined>>();

function sizedKey(src: string, px: number): string {
  return `${src}|${px}`;
}

/**
 * Decodes `src` with its longest edge at `maxPx` (rounded up to a bucket),
 * or returns the cached bitmap. The image is fetched once, its size read
 * from the header, and decoded straight to that size. Failures resolve to
 * `undefined` and are not cached, so a later request tries again.
 */
export function loadSizedImage(src: string | undefined, maxPx: number): Promise<ImageBitmap | undefined> {
  if (!src) return Promise.resolve(undefined);
  const px = bucketPx(maxPx);
  const key = sizedKey(src, px);
  const hit = sized.get(key);
  if (hit) return Promise.resolve(hit);

  let pending = sizedLoading.get(key);
  if (!pending) {
    pending = decodeSized(src, px).then(
      (bitmap) => {
        sizedLoading.delete(key);
        if (bitmap) sized.set(key, bitmap, bitmap.width * bitmap.height * 4);
        return bitmap;
      },
      () => {
        sizedLoading.delete(key);
        return undefined;
      },
    );
    sizedLoading.set(key, pending);
  }
  return pending;
}

async function decodeSized(src: string, px: number): Promise<ImageBitmap | undefined> {
  const blob = await (await fetch(src)).blob();
  const header = imageSizeFromBytes(new Uint8Array(await blob.slice(0, HEADER_BYTES).arrayBuffer()));
  if (!header) return createImageBitmap(blob);
  const target = decodeSize(header, px);
  return createImageBitmap(blob, { resizeWidth: target.width, resizeHeight: target.height, resizeQuality: "medium" });
}

/** The sized bitmap of `src` at `maxPx`, if it has been loaded. */
function peekSized(src: string | undefined, maxPx: number): ImageBitmap | undefined {
  if (!src) return undefined;
  return sized.get(sizedKey(src, bucketPx(maxPx)));
}

/** An `ImageSet` of bitmaps about `maxPx` long, for thumbnails. */
export function sizedImages(maxPx: number): ImageSet {
  return {
    load: (src) => loadSizedImage(src, maxPx),
    get: (src) => peekSized(src, maxPx),
  };
}

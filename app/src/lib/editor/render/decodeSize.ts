/*
 * Pure helpers for decoding attachments at the size they are drawn, so a
 * thumbnail does not hold a 4096 px scan in memory to draw it at 240 px.
 */

export interface Size {
  width: number;
  height: number;
}

/** The size to decode an image of `natural` size at, so its longest edge is `maxPx` (never enlarged). */
export function decodeSize(natural: Size, maxPx: number): Size {
  const longest = Math.max(natural.width, natural.height);
  if (!(maxPx > 0) || longest <= maxPx) return { width: natural.width, height: natural.height };
  const k = maxPx / longest;
  return {
    width: Math.max(1, Math.round(natural.width * k)),
    height: Math.max(1, Math.round(natural.height * k)),
  };
}

/**
 * The next power of two at or above `px`. Decoded sizes are rounded to these,
 * so a few sizes serve every thumbnail and the cache holds few variants.
 */
export function bucketPx(px: number): number {
  let b = 1;
  while (b < px) b *= 2;
  return b;
}

/**
 * The pixel size of a PNG, GIF or JPEG from its first bytes (the header
 * only, without decoding). `undefined` for anything else, or when the bytes
 * stop before the size is known; the caller then decodes the whole image.
 */
export function imageSizeFromBytes(bytes: Uint8Array): Size | undefined {
  const u16be = (i: number) => (bytes[i] << 8) | bytes[i + 1];
  const u32be = (i: number) => ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0;
  const u16le = (i: number) => bytes[i] | (bytes[i + 1] << 8);

  // PNG: signature, then the IHDR chunk's width and height.
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { width: u32be(16), height: u32be(20) };
  }
  // GIF: logical screen size.
  if (bytes.length >= 10 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
    return { width: u16le(6), height: u16le(8) };
  }
  // JPEG: walk the segments to the first start-of-frame marker.
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 4 <= bytes.length) {
      if (bytes[i] !== 0xff) return undefined;
      const marker = bytes[i + 1];
      if (marker === 0xff) {
        i++;
        continue;
      }
      // Standalone markers (RSTn, SOI, EOI, TEM) have no length.
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
        i += 2;
        continue;
      }
      const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isFrame) {
        if (i + 9 > bytes.length) return undefined;
        return { width: u16be(i + 7), height: u16be(i + 5) };
      }
      i += 2 + u16be(i + 2);
    }
  }
  return undefined;
}

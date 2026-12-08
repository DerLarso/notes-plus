import { describe, expect, it } from "vitest";
import { bucketPx, decodeSize, imageSizeFromBytes } from "./decodeSize.ts";
import { ByteLru } from "./byteLru.ts";
import { FULL_IMAGES, imagesFor, sizedImages } from "./images.ts";

describe("decodeSize", () => {
  it("scales the longest edge to the given size and keeps the ratio", () => {
    expect(decodeSize({ width: 1700, height: 960 }, 256)).toEqual({ width: 256, height: 145 });
    expect(decodeSize({ width: 960, height: 1700 }, 256)).toEqual({ width: 145, height: 256 });
  });

  it("never enlarges, and a zero limit keeps the natural size", () => {
    expect(decodeSize({ width: 100, height: 50 }, 256)).toEqual({ width: 100, height: 50 });
    expect(decodeSize({ width: 100, height: 50 }, 0)).toEqual({ width: 100, height: 50 });
  });

  it("never returns a zero edge", () => {
    expect(decodeSize({ width: 4000, height: 1 }, 64)).toEqual({ width: 64, height: 1 });
  });
});

describe("bucketPx", () => {
  it("rounds up to a power of two", () => {
    expect(bucketPx(1)).toBe(1);
    expect(bucketPx(240)).toBe(256);
    expect(bucketPx(256)).toBe(256);
    expect(bucketPx(257)).toBe(512);
    expect(bucketPx(0)).toBe(1);
  });
});

describe("imageSizeFromBytes", () => {
  it("reads a PNG's size from its IHDR chunk", () => {
    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, // signature
      0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, // IHDR length and type
      0, 0, 0x07, 0xd0, // width 2000
      0, 0, 0x03, 0x20, // height 800
    ]);
    expect(imageSizeFromBytes(png)).toEqual({ width: 2000, height: 800 });
  });

  it("reads a GIF's logical screen size", () => {
    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x40, 0x01, 0xf0, 0x00]);
    expect(imageSizeFromBytes(gif)).toEqual({ width: 320, height: 240 });
  });

  it("finds a JPEG's frame header after other segments", () => {
    const jpeg = new Uint8Array([
      0xff, 0xd8, // SOI
      0xff, 0xe0, 0x00, 0x10, ...new Array(14).fill(0), // APP0, length 16
      0xff, 0xc4, 0x00, 0x04, 0x00, 0x00, // DHT (not a frame), length 4
      0xff, 0xc0, 0x00, 0x11, 0x08, // SOF0
      0x01, 0xe0, // height 480
      0x02, 0x80, // width 640
    ]);
    expect(imageSizeFromBytes(jpeg)).toEqual({ width: 640, height: 480 });
  });

  it("gives up on other formats and on truncated headers", () => {
    expect(imageSizeFromBytes(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0]))).toBeUndefined();
    expect(imageSizeFromBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeUndefined();
    expect(imageSizeFromBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11]))).toBeUndefined();
  });
});

describe("imagesFor", () => {
  it("draws cropped images at full size and the rest from the given set", () => {
    const sized = sizedImages(240);
    expect(imagesFor(sized, true)).toBe(FULL_IMAGES);
    expect(imagesFor(sized, false)).toBe(sized);
  });
});

describe("ByteLru", () => {
  it("evicts the least recently used entries once the byte budget is exceeded", () => {
    const evicted: string[] = [];
    const cache = new ByteLru<string>(10, (v) => evicted.push(v));

    cache.set("a", "A", 4);
    cache.set("b", "B", 4);
    expect(cache.bytes).toBe(8);
    expect(evicted).toEqual([]);

    cache.set("c", "C", 4);
    expect(evicted).toEqual(["A"]);
    expect(cache.get("a")).toBeUndefined();
    expect(cache.bytes).toBe(8);

    // Reading "b" makes "c" the oldest.
    expect(cache.get("b")).toBe("B");
    cache.set("d", "D", 4);
    expect(evicted).toEqual(["A", "C"]);
    expect(cache.get("b")).toBe("B");
    expect(cache.get("c")).toBeUndefined();
  });

  it("evicts the value it replaces, and keeps the byte count right", () => {
    const evicted: string[] = [];
    const cache = new ByteLru<string>(100, (v) => evicted.push(v));
    cache.set("a", "A1", 30);
    cache.set("a", "A2", 10);
    expect(evicted).toEqual(["A1"]);
    expect(cache.bytes).toBe(10);
    expect(cache.size).toBe(1);
  });

  it("keeps a single entry larger than the budget", () => {
    const evicted: string[] = [];
    const cache = new ByteLru<string>(10, (v) => evicted.push(v));
    cache.set("big", "BIG", 50);
    expect(cache.get("big")).toBe("BIG");
    expect(evicted).toEqual([]);
  });
});

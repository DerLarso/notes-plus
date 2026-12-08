import type { BlobStore } from "./webStorage";

/*
 * File System Access API backing for the web target (`TARGET=web`).
 *
 * Stores `.rnpf` files directly inside a user-chosen OS directory while
 * keeping small app metadata (settings, recent/pinned lists, directory handle)
 * in the underlying KV store (IndexedDB).
 */

export type FsPermissionState = "granted" | "denied" | "prompt";

export interface FsWritable {
  write(data: Uint8Array<ArrayBuffer> | ArrayBuffer | Blob): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
}

export interface FsFileHandle {
  readonly kind: "file";
  readonly name: string;
  getFile(): Promise<{ arrayBuffer(): Promise<ArrayBuffer> }>;
  createWritable(): Promise<FsWritable>;
}

export interface FsDirectoryHandle {
  readonly kind: "directory";
  readonly name: string;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FsFileHandle>;
  removeEntry(name: string): Promise<void>;
  entries(): AsyncIterable<[string, { readonly kind: "file" | "directory"; readonly name: string }]>;
  queryPermission?(desc: { mode: "read" | "readwrite" }): Promise<FsPermissionState>;
  requestPermission?(desc: { mode: "read" | "readwrite" }): Promise<FsPermissionState>;
}

/** Characters Windows forbids in a file name, plus control characters. */
const ILLEGAL_NAME_CHARS = /[<>:"/\\|?*\x00-\x1f]/;
/** Device names Windows reserves in every directory, whatever the extension. */
const RESERVED_DEVICE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/**
 * A note file name that every OS folder accepts: a bare `.rnpf` name with no
 * path separators, no Windows-illegal characters and no reserved device name
 * (`CON.rnpf` cannot be created on Windows).
 */
export function isSafeNoteFilename(path: string): boolean {
  if (!path || ILLEGAL_NAME_CHARS.test(path)) return false;
  if (!path.toLowerCase().endsWith(".rnpf") || path.length <= 5) return false;
  return !RESERVED_DEVICE_NAME.test(path.slice(0, -".rnpf".length).split(".")[0]);
}

export function supportsDirectoryPicker(): boolean {
  return (
    typeof globalThis !== "undefined" &&
    typeof (globalThis as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker ===
      "function"
  );
}

export async function pickDirectoryHandle(): Promise<FsDirectoryHandle | null> {
  if (!supportsDirectoryPicker()) return null;
  const picker = (
    globalThis as unknown as {
      showDirectoryPicker: (opts?: {
        id?: string;
        mode?: "read" | "readwrite";
      }) => Promise<FsDirectoryHandle>;
    }
  ).showDirectoryPicker;
  try {
    return await picker({ id: "rednotes-notebooks", mode: "readwrite" });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return null;
    throw err;
  }
}

export async function queryDirectoryPermission(
  handle: FsDirectoryHandle,
): Promise<FsPermissionState> {
  if (!handle.queryPermission) return "granted";
  try {
    return await handle.queryPermission({ mode: "readwrite" });
  } catch {
    return "denied";
  }
}

export async function requestDirectoryPermission(
  handle: FsDirectoryHandle,
): Promise<FsPermissionState> {
  if (!handle.requestPermission) return "granted";
  try {
    return await handle.requestPermission({ mode: "readwrite" });
  } catch {
    return "denied";
  }
}

function isNotFound(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === "NotFoundError") ||
    (typeof err === "object" && err !== null && (err as { name?: string }).name === "NotFoundError")
  );
}

export class FsAccessBlobStore implements BlobStore {
  readonly dir: FsDirectoryHandle;
  readonly #kv: BlobStore;
  /** Tail of the writes queued per file name (see `#serialized`). */
  readonly #queues = new Map<string, Promise<void>>();

  constructor(dir: FsDirectoryHandle, kvBacking: BlobStore) {
    this.dir = dir;
    this.#kv = kvBacking;
  }

  /**
   * Runs `task` after the earlier writes or deletes of `path`, so two saves
   * of one note never interleave in the file. Other files are not held up.
   */
  #serialized<T>(path: string, task: () => Promise<T>): Promise<T> {
    const run = (this.#queues.get(path) ?? Promise.resolve()).then(task);
    const tail = run.then(() => undefined, () => undefined);
    this.#queues.set(path, tail);
    void tail.then(() => {
      if (this.#queues.get(path) === tail) this.#queues.delete(path);
    });
    return run;
  }

  async getNote(path: string): Promise<Uint8Array | null> {
    if (!isSafeNoteFilename(path)) return null;
    try {
      const fh = await this.dir.getFileHandle(path);
      const file = await fh.getFile();
      return new Uint8Array(await file.arrayBuffer());
    } catch (err) {
      if (isNotFound(err)) return null;
      throw err;
    }
  }

  async putNote(path: string, bytes: Uint8Array): Promise<void> {
    if (!isSafeNoteFilename(path)) {
      throw new Error(`Refusing to write invalid note filename: ${path}`);
    }
    return this.#serialized(path, async () => {
      let existed = true;
      try {
        await this.dir.getFileHandle(path);
      } catch (err) {
        if (isNotFound(err)) existed = false;
        else throw err;
      }
      let writable: FsWritable | null = null;
      try {
        const fh = await this.dir.getFileHandle(path, { create: true });
        writable = await fh.createWritable();
        const copy = new Uint8Array(bytes);
        await writable.write(copy);
        await writable.close();
      } catch (err) {
        // `createWritable` can fail after the empty file was created: remove it again.
        await writable?.abort?.().catch(() => {});
        if (!existed) await this.dir.removeEntry(path).catch(() => {});
        throw err;
      }
    });
  }

  async deleteNote(path: string): Promise<boolean> {
    if (!isSafeNoteFilename(path)) return false;
    return this.#serialized(path, async () => {
      try {
        await this.dir.getFileHandle(path);
      } catch (err) {
        if (isNotFound(err)) return false;
        throw err;
      }
      await this.dir.removeEntry(path);
      return true;
    });
  }

  async listNotePaths(): Promise<string[]> {
    const paths: string[] = [];
    for await (const [name, entry] of this.dir.entries()) {
      if (entry.kind === "file" && isSafeNoteFilename(name)) {
        paths.push(name);
      }
    }
    return paths;
  }

  getKv<T>(key: string): Promise<T | null> {
    return this.#kv.getKv(key);
  }

  setKv<T>(key: string, value: T): Promise<void> {
    return this.#kv.setKv(key, value);
  }

  updateKv<T>(key: string, updater: (current: T | null) => T): Promise<T> {
    return this.#kv.updateKv(key, updater);
  }
}

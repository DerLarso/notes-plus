/*
 * Browser storage backing for the web target (`TARGET=web`).
 *
 * `IndexedDbBlobStore` stores `.rnpf` archive blobs and JSON metadata in
 * IndexedDB; `MemoryBlobStore` backs unit tests and environments without IDB.
 */

export interface BlobStore {
  getNote(path: string): Promise<Uint8Array | null>;
  putNote(path: string, bytes: Uint8Array): Promise<void>;
  deleteNote(path: string): Promise<boolean>;
  listNotePaths(): Promise<string[]>;
  getKv<T>(key: string): Promise<T | null>;
  setKv<T>(key: string, value: T): Promise<void>;
  updateKv<T>(key: string, updater: (current: T | null) => T): Promise<T>;
}

const DB_NAME = "rednotes-plus-web";
const DB_VERSION = 1;
const STORE_NOTES = "notes";
const STORE_KV = "kv";

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB request failed"));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

export class IndexedDbBlobStore implements BlobStore {
  #db: Promise<IDBDatabase> | null = null;

  #open(): Promise<IDBDatabase> {
    if (!this.#db) {
      this.#db = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NOTES)) {
            db.createObjectStore(STORE_NOTES);
          }
          if (!db.objectStoreNames.contains(STORE_KV)) {
            db.createObjectStore(STORE_KV);
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          db.onclose = () => {
            this.#db = null;
          };
          db.onversionchange = () => {
            db.close();
            this.#db = null;
          };
          resolve(db);
        };
        req.onerror = () => {
          this.#db = null;
          reject(req.error ?? new Error("Could not open IndexedDB"));
        };
        // Another window still holds an older connection, so the upgrade cannot start.
        // Fail this call and let the next one retry instead of hanging.
        req.onblocked = () => {
          this.#db = null;
          reject(new Error("The notes database is open in another window. Close other RedNotes Plus windows and try again."));
        };
      });
    }
    return this.#db;
  }

  async getNote(path: string): Promise<Uint8Array | null> {
    const db = await this.#open();
    const tx = db.transaction(STORE_NOTES, "readonly");
    const raw = await reqToPromise<Uint8Array | ArrayBuffer | undefined>(
      tx.objectStore(STORE_NOTES).get(path),
    );
    if (!raw) return null;
    return raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  }

  async putNote(path: string, bytes: Uint8Array): Promise<void> {
    const db = await this.#open();
    const tx = db.transaction(STORE_NOTES, "readwrite");
    tx.objectStore(STORE_NOTES).put(bytes, path);
    await txDone(tx);
  }

  async deleteNote(path: string): Promise<boolean> {
    const db = await this.#open();
    const tx = db.transaction(STORE_NOTES, "readwrite");
    const done = txDone(tx);
    const store = tx.objectStore(STORE_NOTES);
    let existed = false;
    const req = store.getKey(path);
    req.onsuccess = () => {
      try {
        if (req.result !== undefined) {
          existed = true;
          store.delete(path);
        }
      } catch {
        // An exception here would abort the transaction without a reason.
        // Aborting explicitly makes `done` reject with the real error.
        tx.abort();
      }
    };
    await done;
    return existed;
  }

  async listNotePaths(): Promise<string[]> {
    const db = await this.#open();
    const tx = db.transaction(STORE_NOTES, "readonly");
    const keys = await reqToPromise<IDBValidKey[]>(tx.objectStore(STORE_NOTES).getAllKeys());
    return keys.filter((k): k is string => typeof k === "string");
  }

  async getKv<T>(key: string): Promise<T | null> {
    const db = await this.#open();
    const tx = db.transaction(STORE_KV, "readonly");
    const raw = await reqToPromise<T | undefined>(tx.objectStore(STORE_KV).get(key));
    return raw === undefined ? null : raw;
  }

  async setKv<T>(key: string, value: T): Promise<void> {
    const db = await this.#open();
    const tx = db.transaction(STORE_KV, "readwrite");
    tx.objectStore(STORE_KV).put(value, key);
    await txDone(tx);
  }

  async updateKv<T>(key: string, updater: (current: T | null) => T): Promise<T> {
    const db = await this.#open();
    const tx = db.transaction(STORE_KV, "readwrite");
    const done = txDone(tx);
    const store = tx.objectStore(STORE_KV);
    let next!: T;
    let failure: unknown = null;
    const req = store.get(key);
    req.onsuccess = () => {
      // Throws in an IDB callback abort the transaction silently. Catch them,
      // abort on purpose, and rethrow the updater's own error below.
      try {
        const current = req.result === undefined ? null : (req.result as T);
        next = updater(current);
        store.put(next, key);
      } catch (err) {
        failure = err;
        tx.abort();
      }
    };
    try {
      await done;
    } catch (err) {
      throw failure ?? err;
    }
    return next;
  }
}

export class MemoryBlobStore implements BlobStore {
  #notes = new Map<string, Uint8Array>();
  #kv = new Map<string, unknown>();

  async getNote(path: string): Promise<Uint8Array | null> {
    const bytes = this.#notes.get(path);
    return bytes ? new Uint8Array(bytes) : null;
  }

  async putNote(path: string, bytes: Uint8Array): Promise<void> {
    this.#notes.set(path, new Uint8Array(bytes));
  }

  async deleteNote(path: string): Promise<boolean> {
    return this.#notes.delete(path);
  }

  async listNotePaths(): Promise<string[]> {
    return [...this.#notes.keys()];
  }

  async getKv<T>(key: string): Promise<T | null> {
    if (!this.#kv.has(key)) return null;
    const val = this.#kv.get(key);
    try {
      return structuredClone(val) as T;
    } catch {
      return val as T;
    }
  }

  async setKv<T>(key: string, value: T): Promise<void> {
    try {
      this.#kv.set(key, structuredClone(value));
    } catch {
      this.#kv.set(key, value);
    }
  }

  async updateKv<T>(key: string, updater: (current: T | null) => T): Promise<T> {
    const current = await this.getKv<T>(key);
    const next = updater(current);
    await this.setKv(key, next);
    return (await this.getKv<T>(key)) as T;
  }
}

export function createDefaultBlobStore(): BlobStore {
  return typeof indexedDB !== "undefined" ? new IndexedDbBlobStore() : new MemoryBlobStore();
}

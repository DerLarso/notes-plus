import type { FsWritable } from "./webFsStore";

/*
 * "Save as…" on the web target writes a copy of the note to a file the user
 * picks, where the browser can (`window.showSaveFilePicker`, Chromium), and
 * downloads it otherwise. The library copy in the web store is saved either way.
 *
 * The picker needs the click's user activation, so `chooseSaveFile` must be
 * called before any other await in the save. Its promise never rejects: a
 * cancel is an answer, not an error.
 */

export interface FsSaveFileHandle {
  createWritable(): Promise<FsWritable>;
}

export type SaveTarget =
  | { kind: "file"; handle: FsSaveFileHandle }
  | { kind: "download" }
  | { kind: "cancelled" }
  | { kind: "failed"; message: string };

interface SaveFilePickerOptions {
  suggestedName: string;
  types: Array<{ description: string; accept: Record<string, string[]> }>;
}

const NOTEBOOK_TYPES = [
  { description: "RedNotes Plus notebook", accept: { "application/octet-stream": [".rnpf"] } },
];

export async function chooseSaveFile(suggestedName: string): Promise<SaveTarget> {
  const host = globalThis as unknown as {
    showSaveFilePicker?: (options: SaveFilePickerOptions) => Promise<FsSaveFileHandle>;
  };
  if (typeof host.showSaveFilePicker !== "function") return { kind: "download" };
  try {
    const handle = await host.showSaveFilePicker({ suggestedName, types: NOTEBOOK_TYPES });
    return { kind: "file", handle };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return { kind: "cancelled" };
    return { kind: "failed", message: err instanceof Error ? err.message : String(err) };
  }
}

export async function writeFileCopy(handle: FsSaveFileHandle, bytes: Uint8Array): Promise<void> {
  const writable = await handle.createWritable();
  // Copied, as `triggerDownload` does, so the bytes are a plain ArrayBuffer view.
  await writable.write(new Uint8Array(bytes));
  await writable.close();
}

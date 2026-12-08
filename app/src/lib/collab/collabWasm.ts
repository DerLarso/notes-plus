/*
 * Lazy loader for `collab-wasm` (`app/src/lib/collab/wasm/`).
 *
 * Loaded ONLY when the user starts/joins a collaboration session or P2P
 * notebook transfer on the web target, keeping single-user PWA startup lean.
 */

import type * as CollabWasmMod from "#lib/collab/wasm/collab_wasm.js";

export type CollabWasm = typeof CollabWasmMod;

let cached: Promise<CollabWasm> | null = null;

export function loadCollabWasm(): Promise<CollabWasm> {
  if (!cached) {
    cached = (async () => {
      const mod = await import("#lib/collab/wasm/collab_wasm.js");
      await mod.default();
      return mod;
    })().catch((err) => {
      cached = null;
      throw err;
    });
  }
  return cached;
}

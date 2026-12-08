import type { Block, Page } from "#lib/tauri/bindings.ts";

/*
 * The attachments a page draws: its imported PDF background and the images
 * on every layer. A thumbnail or a scroll page depends only on these asset
 * revisions (`pageAssetRevs` in assetRevisions.svelte.ts), so an attachment
 * that arrives late repaints the pages that use it and no others.
 *
 * Pure, so it is tested without the webview. The blocks are read through
 * the note's proxies rather than `plainBlocks`: this runs for every page of
 * a note when the overview opens, and a plain copy would snapshot every
 * stroke of every page just to read the type of each block.
 */

interface PageMemo {
  background: string | null;
  /** The `blocks` array of each layer, by identity. */
  blocks: readonly (readonly Block[])[];
  ids: readonly string[];
}

const pages = new WeakMap<Page, PageMemo>();
/** Image asset ids of one layer's blocks, by the identity of that array. */
const layers = new WeakMap<readonly Block[], string[]>();

/**
 * The distinct asset ids a page draws, background first. The same array is
 * returned for the same page while its layers' blocks are unchanged; the
 * caller must not change it.
 */
export function pageAssetIds(page: Page): readonly string[] {
  const blocks = page.layers.map((l) => l.blocks);
  const hit = pages.get(page);
  if (
    hit &&
    hit.background === page.background_asset &&
    hit.blocks.length === blocks.length &&
    hit.blocks.every((b, i) => b === blocks[i])
  ) {
    return hit.ids;
  }

  const ids = new Set<string>();
  if (page.background_asset) ids.add(page.background_asset);
  for (const b of blocks) for (const id of imageIds(b)) ids.add(id);

  const result = [...ids];
  pages.set(page, { background: page.background_asset, blocks, ids: result });
  return result;
}

function imageIds(blocks: readonly Block[]): string[] {
  let ids = layers.get(blocks);
  if (!ids) {
    ids = [];
    for (const b of blocks) if (b.type === "Image") ids.push(b.asset);
    layers.set(blocks, ids);
  }
  return ids;
}

/** The revision of each id, in order. */
export function revisionsOf(ids: readonly string[], revision: (id: string) => number): number[] {
  return ids.map(revision);
}

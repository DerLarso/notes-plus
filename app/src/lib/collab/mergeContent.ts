import type { Block, Layer, Page } from "#lib/tauri/bindings.ts";
import { applyOrdered, diffBlocks, sameItems, type LayerDiff } from "#lib/state/layerDiff.ts";
import { canonical } from "#lib/state/pageDiff.ts";

/*
 * Folds the pages of a live session into the local pages. A remote change
 * arrives as a whole snapshot of the notebook, so the merge compares it with
 * what is here and changes only what differs.
 *
 * Blocks are never edited in place (a changed block gets a new id), so a
 * block known locally by its id is the same block and keeps its object. A
 * page whose settings and layers did not change keeps its object too, and its
 * layers are changed in place, as `linkedNotes.svelte.ts` does. History entries
 * and the ink caches hold these objects, so they stay valid. The block-level
 * diffs are returned for the gesture in progress (`HistoryManager.rebaseGesture`).
 *
 * A change made here whose send to the session has not finished is not in
 * the snapshot yet. The caller names those ids (`MergeOptions`), and they win
 * here until the send is done: an added block or page stays, a removed one
 * stays removed.
 */

export interface LayerUpdate {
  /**
   * The layer that holds `blocks` after the merge. It is the local object when
   * its page is kept, and the caller then assigns `blocks` to it. When the page
   * is replaced, it is a new object that already holds `blocks`.
   */
  layer: Layer;
  /** The merged blocks: the same objects wherever the layer did not change. */
  blocks: Block[];
  /** The change from the layer's blocks before the merge to `blocks`. */
  diff: LayerDiff;
}

export interface MergedPages {
  /** The page list after the merge. Unchanged pages keep their objects. */
  pages: Page[];
  /** Whether the page list differs by identity from the local list. */
  pagesChanged: boolean;
  /** Layers whose blocks changed. */
  layers: LayerUpdate[];
}

export interface MergeOptions {
  /** Ids of blocks changed here whose send to the session has not finished. */
  pendingBlocks?: ReadonlySet<string>;
  /** Ids of pages changed or removed here whose send to the session has not finished. */
  pendingPages?: ReadonlySet<string>;
  /**
   * Reads a layer's blocks for their ids, without the caller's proxies (the
   * app passes `plainBlocks`, see `editor/plain.svelte.ts`, which this file
   * does not import so it runs without the Svelte compiler). Identity by default.
   */
  plain?: (blocks: readonly Block[]) => readonly Block[];
}

const NONE: ReadonlySet<string> = new Set();

export function mergeNotePages(
  local: readonly Page[],
  incoming: readonly Page[],
  options: MergeOptions = {},
): MergedPages {
  const plain = options.plain ?? ((blocks: readonly Block[]) => blocks);
  const pendingBlocks = options.pendingBlocks ?? NONE;
  const pendingPages = options.pendingPages ?? NONE;

  const localPages = new Map(local.map((p) => [p.id, p]));
  const localLayers = new Map<string, Layer>();
  // The layer each block is in here, by block id. Read through `plain`, so no
  // proxy is walked for the whole note.
  const home = new Map<string, string>();
  for (const page of local) {
    for (const layer of page.layers) {
      localLayers.set(layer.id, layer);
      for (const b of plain(layer.blocks)) home.set(b.id, layer.id);
    }
  }

  // The objects of one layer's blocks, read on first use: a layer that did not
  // change is never walked.
  const stored = new Map<string, Map<string, Block>>();
  const storedBlock = (id: string): Block | undefined => {
    const layerId = home.get(id);
    if (layerId === undefined) return undefined;
    let byId = stored.get(layerId);
    if (!byId) {
      byId = new Map(localLayers.get(layerId)!.blocks.map((b) => [b.id, b]));
      stored.set(layerId, byId);
    }
    return byId.get(id);
  };

  const layers: LayerUpdate[] = [];

  // The incoming blocks, with the local object for every block known by id.
  // The layer's own array is kept when nothing in it changed.
  const mergeBlocks = (incomingBlocks: readonly Block[], ll: Layer | undefined): Block[] => {
    if (ll && sameIds(incomingBlocks, plain(ll.blocks))) return ll.blocks as Block[];

    // A block removed here and not sent yet is still in the snapshot: it stays out.
    const kept = incomingBlocks
      .filter((b) => home.has(b.id) || !pendingBlocks.has(b.id))

      .map((b) => storedBlock(b.id) ?? b);
    // A block added here and not sent yet is not in the snapshot: it goes back in, where it is here.
    const waiting = ll ? plain(ll.blocks).filter((b) => pendingBlocks.has(b.id)) : [];
    const merged = waiting.length
      ? applyOrdered(kept, {
          removed: [],
          added: waiting.map((b) => storedBlock(b.id) ?? b),
          order: plain(ll!.blocks).map((b) => b.id),
          reordered: false,
        })
      : kept;
    return ll && sameItems(merged, ll.blocks) ? (ll.blocks as Block[]) : merged;
  };

  const mergePage = (ip: Page): Page => {
    const lp = localPages.get(ip.id);

    if (lp && (pageShape(lp) === pageShape(ip) || pendingPages.has(ip.id))) {
      // Same settings and the same layers, or settings changed here and not
      // sent yet (here wins for them): the page stays, its layers take the snapshot's blocks.
      const incomingLayers = new Map(ip.layers.map((l) => [l.id, l]));
      for (const ll of lp.layers) {
        const il = incomingLayers.get(ll.id);
        if (!il) continue;
        const blocks = mergeBlocks(il.blocks, ll);
        if (blocks !== ll.blocks) layers.push({ layer: ll, blocks, diff: diffBlocks(ll.id, ll.blocks, blocks) });
      }
      return lp;
    }

    // The page is new or its settings changed: a new page object, with the
    // layers' blocks still taken from the local objects.
    const newLayers = ip.layers.map((il): Layer => {
      const ll = localLayers.get(il.id);
      const blocks = mergeBlocks(il.blocks, ll);
      const layer: Layer = { ...il, blocks };
      if (ll && blocks !== ll.blocks) layers.push({ layer, blocks, diff: diffBlocks(ll.id, ll.blocks, blocks) });
      return layer;
    });
    return { ...ip, layers: newLayers };
  };

  // A page deleted here and not sent yet is still in the snapshot: it stays out.
  const fromSnapshot = incoming
    .filter((ip) => localPages.has(ip.id) || !pendingPages.has(ip.id))

    .map(mergePage);
  // A page added here and not sent yet goes back in, where it is here.
  const incomingIds = new Set(incoming.map((p) => p.id));
  const waiting = local.filter((p) => pendingPages.has(p.id) && !incomingIds.has(p.id));
  const pages = applyOrdered(fromSnapshot, {
    removed: [],
    added: waiting,
    order: local.map((p) => p.id),
    reordered: false,
  });

  return { pages, pagesChanged: !sameItems(pages, local), layers };
}

/** Whether two block lists hold the same ids in the same order. */
function sameIds(a: readonly Block[], b: readonly Block[]): boolean {
  return a.length === b.length && a.every((x, i) => x.id === b[i].id);
}

/** A page's settings and its layers' settings, without the blocks. */
function pageShape(p: Page): string {
  return canonical({ ...p, layers: p.layers.map((l) => ({ ...l, blocks: undefined })) });
}

import type { Layer } from "#lib/tauri/bindings.ts";
import { firstContentLayerIndex, isContentLayer } from "./layers.ts";

type LayerRef = Pick<Layer, "id" | "kind">;

/**
 * Index of the layer a page shows: the one chosen for it (by id) if that is
 * still a drawing layer, else the page's first drawing layer, else 0. Ids,
 * not indices, so a layer added, moved or removed elsewhere does not change
 * which layer is shown.
 */
export function resolveActiveLayer(layers: readonly LayerRef[], chosen: string | undefined): number {
  const i = chosen === undefined ? -1 : layers.findIndex((l) => l.id === chosen);
  if (i !== -1 && isContentLayer(layers[i])) return i;
  const first = firstContentLayerIndex(layers);
  return first === -1 ? 0 : first;
}

/**
 * The per-page choices (`State.active_layers`) with `pageId` set to
 * `layerId`. Entries for pages that are gone, and for layers that are no
 * longer drawing layers on their page, are left out. Returns a new object:
 * the note's maps are never changed in place.
 */
export function withActiveLayer(
  map: Readonly<Partial<Record<string, string>>>,
  pageId: string,
  layerId: string,
  pages: readonly { id: string; layers: readonly LayerRef[] }[],
): Record<string, string> {
  const next: Record<string, string> = {};
  for (const page of pages) {
    const chosen = page.id === pageId ? layerId : map[page.id];
    if (chosen === undefined) continue;
    if (page.layers.some((l) => l.id === chosen && isContentLayer(l))) next[page.id] = chosen;
  }
  return next;
}

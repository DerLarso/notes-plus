import { SvelteMap } from "svelte/reactivity";
import type { Page } from "#lib/tauri/bindings.ts";
import { pageAssetIds, revisionsOf } from "#lib/editor/pageAssets.ts";

/*
 * Attachments that arrived after the webview had already asked for them
 * (a guest's images, fetched from the room after the join; see
 * `collab-asset-ready`). The first attempt failed, so the image URL has to
 * change before it loads again: `sessionAssets` adds the revision to the URL,
 * and the decoded-image cache and the webview then treat it as a new one.
 */

const revisions = new SvelteMap<string, number>();
/** Counts every bump, so one dependency invalidates everything that draws attachments. */
let epoch = $state(0);

export function bumpAsset(id: string): void {
  revisions.set(id, (revisions.get(id) ?? 0) + 1);
  epoch++;
}

/** How often `id` has arrived again; 0 while it has never been bumped. */
export function assetRevision(id: string): number {
  return revisions.get(id) ?? 0;
}

/**
 * The revisions of the attachments `page` draws. Reading them tracks only
 * those keys, so a bump of another attachment leaves this list unchanged.
 */
export function pageAssetRevs(page: Page): number[] {
  return revisionsOf(pageAssetIds(page), assetRevision);
}

/** Used by the live canvas, which draws attachments by URL outside the reactive graph. */
export function assetEpoch(): number {
  return epoch;
}

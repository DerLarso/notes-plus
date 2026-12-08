import type { Layer, Page } from "#lib/tauri/bindings.ts";
import { applyOrdered, diffOrdered, sameItems } from "./layerDiff";

/*
 * Undo and redo of a step that added, removed, moved or changed pages, for
 * when the page list has changed since: a peer in a live session, or another
 * window, added or removed pages. The step's own changes are applied by id to
 * the current list, as `layerDiff.ts` does for blocks, so what others did
 * since stays. Restoring the whole list would delete their pages and layers.
 *
 * A page or layer object holds its layers' live `blocks`, which other windows
 * keep editing, so the blocks of a layer that is still there are never taken
 * from the step's objects. Block changes on the current page are restored by
 * the history patches (`historyManager.svelte.ts`).
 */

/**
 * The page list after the step `from` -> `to`, applied to `current`. When
 * `current` is still exactly `from`, this is `to` itself.
 */
export function rebasePages(current: readonly Page[], from: readonly Page[], to: readonly Page[]): Page[] {
  if (sameItems(current, from)) return [...to];
  const fromById = byId(from);
  const toById = byId(to);
  const base = current.map((cp) => {
    const fp = fromById.get(cp.id);
    const tp = toById.get(cp.id);
    return fp && tp && fp !== tp ? rebasePage(cp, fp, tp) : cp;
  });
  return applyOrdered(base, diffOrdered(from, to));
}

/** The index of page `id` in `pages`, or the clamped `index` when it has gone (a peer deleted it). */
export function pageIndexFor(pages: readonly Page[], id: string, index: number): number {
  const i = pages.findIndex((p) => p.id === id);
  if (i !== -1) return i;
  return Math.max(0, Math.min(index, pages.length - 1));
}

/** The ids of the pages in `before` that `after` no longer has. */
export function droppedPageIds(before: readonly Page[], after: readonly Page[]): string[] {
  const now = new Set(after.map((p) => p.id));
  return before.filter((p) => !now.has(p.id)).map((p) => p.id);
}

function rebasePage(cur: Page, from: Page, to: Page): Page {
  const settings = rebaseFields(cur, from, to, ["layers"]);
  return { ...settings, layers: rebaseLayers(cur.layers, from.layers, to.layers) };
}

function rebaseLayers(cur: readonly Layer[], from: readonly Layer[], to: readonly Layer[]): Layer[] {
  const fromById = byId(from);
  const toById = byId(to);
  const base = cur.map((cl) => {
    const fl = fromById.get(cl.id);
    const tl = toById.get(cl.id);
    return fl && tl && fl !== tl ? rebaseFields(cl, fl, tl, ["blocks"]) : cl;
  });
  return applyOrdered(base, diffOrdered(from, to));
}

/** `cur` with the fields the step changed set to their new values; the others keep what `cur` has. */
function rebaseFields<T extends object>(cur: T, from: T, to: T, skip: readonly string[]): T {
  const f = from as Record<string, unknown>;
  const t = to as Record<string, unknown>;
  const next: Record<string, unknown> = { ...(cur as Record<string, unknown>) };
  for (const key of new Set([...Object.keys(f), ...Object.keys(t)])) {
    if (skip.includes(key) || sameValue(f[key], t[key])) continue;
    next[key] = t[key];
  }
  return next as T;
}

function byId<T extends { id: string }>(items: readonly T[]): Map<string, T> {
  return new Map(items.map((item) => [item.id, item]));
}

/** Whether two values are equal whatever their key order (see `canonical`). */
export function sameValue(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b);
}

/**
 * A string that is equal for equal values whatever their key order. Fields
 * that are `undefined` count as absent: a page from disk and one from a
 * snapshot may omit or order them differently.
 */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((v) => canonical(v)).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const o = value as Record<string, unknown>;
    const keys = Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

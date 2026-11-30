import type { File } from "#lib/tauri/bindings.ts";
import { fsStore } from "#lib/state/fsStore.svelte.ts";
import { moveNotebook, renameFolder } from "./actions.svelte.ts";
import { folderDropPath, notebookMoves } from "./browser";

/*
 * Dragging notebooks and folders in the file browser, with pointer events
 * (like the page overview) rather than HTML drag and drop: those work the
 * same for mouse, pen and touch, and Tauri's native file drop does not get
 * in the way. A mouse drags a card itself; a pen or finger drags it by its
 * grip, so swiping the dashboard still scrolls.
 *
 * Drop targets are elements with \`data-drop-folder="<path>"\` ("" is the top
 * level): folder cards, breadcrumb parts, the Up button, the folder tree.
 * Resting on a folder card (\`data-spring\`) for a moment opens it, so a
 * notebook can go several folders deep in one drag.
 */

export type DragItem = { kind: "notebook"; file: File } | { kind: "folder"; path: string };

/** Pixels a mouse moves before a press becomes a drag (a click otherwise). */
const THRESHOLD = 6;
/** Resting on a folder card this long opens it. */
const SPRING_MS = 600;

class LibraryDrag {
  item = $state<DragItem>();
  x = $state(0);
  y = $state(0);
  /** The folder the item would be dropped into, if it may go there. */
  target = $state<string>();

  #springTimer: ReturnType<typeof setTimeout> | undefined;
  #springOn: string | undefined;

  /** Where `item` lands when dropped on `folder`, or null if nowhere. */
  accepts(item: DragItem, folder: string): boolean {
    return item.kind === "notebook" ? notebookMoves(item.file.folder, folder) : folderDropPath(item.path, folder) !== null;
  }

  start(item: DragItem, x: number, y: number) {
    this.item = item;
    this.move(x, y);
  }

  move(x: number, y: number) {
    this.x = x;
    this.y = y;
    const item = this.item;
    if (!item) return;
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drop-folder]");
    const folder = el?.dataset.dropFolder;
    this.target = folder !== undefined && this.accepts(item, folder) ? folder : undefined;
    this.#spring(el && folder !== undefined && el.dataset.spring !== undefined ? folder : undefined);
  }

  #spring(folder: string | undefined) {
    if (folder === this.#springOn) return;
    clearTimeout(this.#springTimer);
    this.#springOn = folder;
    if (folder === undefined) return;
    this.#springTimer = setTimeout(() => {
      this.#springOn = undefined;
      fsStore.store.enterPath(folder);
    }, SPRING_MS);
  }

  async drop() {
    const item = this.item;
    const target = this.target;
    this.cancel();
    if (!item || target === undefined) return;
    if (item.kind === "notebook") await moveNotebook(item.file, target || null);
    else {
      const to = folderDropPath(item.path, target);
      if (to) await renameFolder(item.path, to);
    }
  }

  cancel() {
    clearTimeout(this.#springTimer);
    this.#springOn = undefined;
    this.item = undefined;
    this.target = undefined;
  }
}

export const libraryDrag = new LibraryDrag();

/**
 * Makes an element draggable as `item()`. `grip`: the element is a drag
 * handle, which any pointer drags at once; otherwise only a mouse drags
 * (after a few pixels, so a click stays a click).
 */
export function draggable(node: HTMLElement, opts: { item: () => DragItem; grip?: boolean; enabled?: boolean }) {
  let o = opts;
  let press: { id: number; x: number; y: number } | undefined;
  let suppressClick = false;

  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 || o.enabled === false) return;
    if (!o.grip && e.pointerType !== "mouse") return;
    if (o.grip) {
      e.preventDefault();
      e.stopPropagation();
    }
    press = { id: e.pointerId, x: e.clientX, y: e.clientY };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    if (o.grip) libraryDrag.start(o.item(), e.clientX, e.clientY);
  };

  const onMove = (e: PointerEvent) => {
    if (!press || e.pointerId !== press.id) return;
    if (!libraryDrag.item) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) <= THRESHOLD) return;
      libraryDrag.start(o.item(), e.clientX, e.clientY);
    }
    e.preventDefault();
    libraryDrag.move(e.clientX, e.clientY);
  };

  const end = () => {
    press = undefined;
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onCancel);
  };

  const onUp = (e: PointerEvent) => {
    if (!press || e.pointerId !== press.id) return;
    const dragged = !!libraryDrag.item;
    end();
    if (!dragged) return;
    // The release ends in a click on the card; it must not also open it.
    suppressClick = true;
    setTimeout(() => (suppressClick = false), 0);
    libraryDrag.drop();
  };

  const onCancel = (e: PointerEvent) => {
    if (!press || e.pointerId !== press.id) return;
    end();
    libraryDrag.cancel();
  };

  const onClick = (e: MouseEvent) => {
    if (!suppressClick) return;
    suppressClick = false;
    e.preventDefault();
    e.stopPropagation();
  };

  node.addEventListener("pointerdown", onDown);
  node.addEventListener("click", onClick, true);
  return {
    update(next: typeof opts) {
      o = next;
    },
    destroy() {
      // Opening a folder mid-drag removes the card being dragged: its
      // window listeners stay until the drag ends.
      if (!libraryDrag.item) end();
      node.removeEventListener("pointerdown", onDown);
      node.removeEventListener("click", onClick, true);
    },
  };
}

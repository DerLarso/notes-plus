/*
 * Web builds only. The browser can close or reload the page without the
 * app's close request (`window.onCloseRequested` is a no-op there), so
 * unsaved notes are written when the page hides, and a `beforeunload` prompt
 * guards whatever is still unsaved. The desktop app quits through its own
 * close request and does not install this.
 */

/** What the guard reads of a tab (`Tab` satisfies it). */
export interface GuardedTab {
  readonly unsaved: boolean;
  readonly unfiled: boolean;
}

/**
 * Tabs a page hide can write: unsaved, with a file or library slot to save
 * into. An unfiled tab (opened from an exported file, not saved yet) has
 * neither, so only the leave prompt covers it.
 */
export function flushableTabs<T extends GuardedTab>(tabs: readonly T[]): T[] {
  return tabs.filter((t) => t.unsaved && !t.unfiled);
}

/** Whether leaving now would lose something, so the browser should ask first. */
export function needsLeaveGuard(tabs: readonly GuardedTab[]): boolean {
  return tabs.some((t) => t.unsaved);
}

export interface UnloadGuardTarget extends EventTarget {
  readonly document: EventTarget & { readonly visibilityState: DocumentVisibilityState };
}

export interface UnloadGuardDeps<T extends GuardedTab> {
  tabs: () => readonly T[];
  /**
   * Without autosave an edit is saved only when the user saves it, so a
   * page hide writes nothing; the leave prompt still applies.
   */
  autosave: () => boolean;
  save: (tab: T) => void;
}

/** Installs the guard on `target`; returns the disposer. */
export function installUnloadGuard<T extends GuardedTab>(
  target: UnloadGuardTarget,
  deps: UnloadGuardDeps<T>,
): () => void {
  // Saves start here and may not finish before the page is gone; that is the
  // best a browser allows, and the leave prompt covers the rest.
  const flush = () => {
    if (!deps.autosave()) return;
    for (const tab of flushableTabs(deps.tabs())) deps.save(tab);
  };
  const onVisibilityChange = () => {
    if (target.document.visibilityState === "hidden") flush();
  };
  const onBeforeUnload = (e: Event) => {
    if (!needsLeaveGuard(deps.tabs())) return;
    e.preventDefault();
    // Older browsers show the prompt only when returnValue is set.
    (e as BeforeUnloadEvent).returnValue = "";
  };

  target.document.addEventListener("visibilitychange", onVisibilityChange);
  target.addEventListener("pagehide", flush);
  target.addEventListener("beforeunload", onBeforeUnload);
  return () => {
    target.document.removeEventListener("visibilitychange", onVisibilityChange);
    target.removeEventListener("pagehide", flush);
    target.removeEventListener("beforeunload", onBeforeUnload);
  };
}

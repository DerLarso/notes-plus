import { commands, type File, type FileProblem } from "#lib/tauri/bindings.ts";
import { FileSystemNavigator, isFolder } from "#lib/util/fileSystem.svelte.ts";
import { Store } from "#lib/util/store.svelte.ts";

export const fsStore = new Store<FileSystemNavigator>(
  new FileSystemNavigator({
    Folder: {
      content: [],
      name: "root",
    },
  }),
);

/** The most recently edited notes, for the dashboard. */
export const recentStore = new Store<File[]>([]);

/** Note files in the notebooks folder that could not be read. */
export const problemsStore = new Store<FileProblem[]>([]);

const RECENT = 6;

let running: Promise<void> | undefined;
/** A scan queued behind the running one, shared by every call made meanwhile. */
let queued: Promise<void> | undefined;
let queuedGoTo: string | undefined;

/**
 * Re-indexes the notebooks folder: the browsable tree, the recent list and
 * the files that could not be read. Keeps the browser where it was when
 * possible.
 *
 * A call made while a scan runs cannot use that scan: it may have started
 * before the caller's change (a rename, a save). It waits for one more scan
 * instead, which all calls made meanwhile share.
 */
export function loadNotebooks(goTo?: string): Promise<void> {
  if (!running) {
    running = scan(goTo).finally(() => (running = undefined));
    return running;
  }
  queuedGoTo = goTo ?? queuedGoTo;
  // The running scan's own callers see its failure; this one still runs.
  queued ??= running.catch(() => {}).then(() => {
    const go = queuedGoTo;
    queued = queuedGoTo = undefined;
    return loadNotebooks(go);
  });
  return queued;
}

async function scan(goTo?: string) {
  const notebooks = await commands.getNotebooks();
  if (!notebooks) return;

  if (isFolder(notebooks.root)) {
    const path = goTo ?? fsStore.store.path;
    const nav = new FileSystemNavigator(notebooks.root);
    if (path && nav.allFolders.includes(path)) nav.enterPath(path);
    fsStore.store = nav;
    // From the same scan; a second command would index the folder again.
    recentStore.store = [...nav.allFiles]
      .sort((a, b) => Number(b.edited_at) - Number(a.edited_at))
      .slice(0, RECENT);
  }
  problemsStore.store = notebooks.problems;
}

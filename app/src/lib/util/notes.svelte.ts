import { goto } from "$app/navigation";
import { resolve } from "$app/paths";
import { tabManager } from "#lib/state/tabManager.svelte.ts";
import { lassoManager } from "#lib/editor/state/lassoManager.svelte.ts";
import { textEditor } from "#lib/editor/state/textEditor.svelte.ts";
import { contentManager } from "#lib/state/contentManager.svelte.ts";
import { commands, type OpenData } from "#lib/tauri/bindings.ts";

/** A new notebook, in `folder` if given (the file browser's "New notebook here"). */
export async function newNote(folder?: string | null) {
  const noteData = await commands.newNote();
  if (folder) noteData.meta.folder = folder;
  tabManager.add(noteData, true);
}

export function openNotes(files?: OpenData[]) {
  if (!files?.length) return;
  // As when switching tabs: the open tab's selection and text box end here,
  // or the selection stayed drawn over the new tab.
  textEditor.commit();
  lassoManager.reset();
  files.forEach(({ note_data: d, path, assets, is_external }, i, a) => {
    tabManager.add(d, i === a.length - 1, path, assets, is_external);
    if (i === a.length - 1) goto(resolve("/edit/[id]", { id: d.meta.id }));
  });
}

/** Shows tab `i` (as clicking it in the tab bar does). */
export function switchTab(i: number) {
  const tab = tabManager.tabs[i];
  if (!tab) return;
  textEditor.commit();
  lassoManager.reset();
  tabManager.activeTab = i;
  goto(resolve("/edit/[id]", { id: tab.note.meta.id }));
}

/** The next (or previous) tab, wrapping around. */
export function cycleTab(step: 1 | -1) {
  const n = tabManager.tabs.length;
  if (n === 0) return;
  const from = tabManager.activeTab === -1 ? (step > 0 ? -1 : 0) : tabManager.activeTab;
  switchTab((from + step + n) % n);
}

/** Opens the most recently closed notebook again, if it still opens. */
export async function reopenClosedTab() {
  const path = tabManager.recentlyClosed.pop();
  if (path) openNotes(await commands.openNotes([path]));
}

/** Opens the notebook at `path` (or its tab, if open) at page `page`. */
export async function openAtPage(path: string, page?: number | null) {
  const open = tabManager.tabs.findIndex((t) => t.path === path);
  if (open !== -1) switchTab(open);
  else openNotes(await commands.openNotes([path]));
  if (page != null && tabManager.tab?.path === path) contentManager.currentPage = page;
}

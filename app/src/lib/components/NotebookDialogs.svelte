<script lang="ts">
  import { tick } from "svelte";
  import { IconCheck } from "@tabler/icons-svelte";
  import {
    libraryDialog,
    moveNotebook,
    renameFolder,
    renameNotebook,
    saveToLibrary,
    setNotebookTags,
  } from "#lib/library/actions.svelte.ts";
  import { allTags } from "#lib/library/tags.ts";
  import { fsStore } from "#lib/state/fsStore.svelte.ts";
  import TagInput from "./TagInput.svelte";
  import FolderPicker from "./FolderPicker.svelte";
  import Overlay from "./Overlay.svelte";

  /*
   * The dialogs behind the notebook context menu: rename a notebook, move it
   * to a folder, rename a folder. Enter confirms, Escape cancels.
   */
  const d = $derived(libraryDialog.current);

  let text = $state("");
  let folder = $state<string | null>(null);
  let tags = $state<string[]>([]);
  let input = $state<HTMLInputElement>();
  let busy = $state(false);

  // Prefill when a dialog opens, and select the text so typing replaces it.
  $effect(() => {
    if (!d) return;
    if (d.kind === "rename") text = d.file.title;
    else if (d.kind === "renameFolder") text = d.folder;
    else if (d.kind === "tags") tags = [...d.file.tags];
    else if (d.kind === "saveToLibrary") {
      text = d.tab.note.meta.title;
      folder = d.tab.note.meta.folder;
      tags = [...d.tab.note.meta.tags];
    } else folder = d.file.folder;
    tick().then(() => input?.select());
  });

  const close = () => (libraryDialog.current = undefined);

  async function confirm() {
    if (!d || busy) return;
    busy = true;
    try {
      if (d.kind === "rename") await renameNotebook(d.file, text);
      else if (d.kind === "move") await moveNotebook(d.file, folder);
      else if (d.kind === "tags") await setNotebookTags(d.file, tags);
      else if (d.kind === "saveToLibrary") {
        if (!(await saveToLibrary(d.tab, { title: text, folder, tags }))) return;
      } else {
        const to = text.split("/").map((s) => s.trim()).filter(Boolean).join("/");
        if (to && to !== d.folder) await renameFolder(d.folder, to);
      }
      close();
    } finally {
      busy = false;
    }
  }

  const titles = {
    rename: "Rename notebook",
    move: "Move to folder",
    tags: "Tags",
    renameFolder: "Rename folder",
    saveToLibrary: "Save to library",
  } as const;

  const confirmLabel = $derived(
    !d
      ? ""
      : d.kind === "move"
        ? "Move"
        : d.kind === "tags"
          ? "Save"
          : d.kind === "saveToLibrary"
            ? "Save to library"
            : "Rename",
  );
</script>

<Overlay visible={!!d} closeCb={close} title={d ? titles[d.kind] : ""} minHeight>
  {#if d}
    <form
      class="flex flex-col gap-4"
      onsubmit={(e) => {
        e.preventDefault();
        confirm();
      }}
    >
      {#if d.kind === "saveToLibrary"}
        <p class="text-content-2">
          This notebook is a file outside your library, so it is not on Home
          or in search. A copy goes into your library and this tab continues
          with it; the original file stays where it is.
        </p>
        <input
          bind:this={input}
          bind:value={text}
          class="h-12 px-3 rounded-xl bg-base-3 text-lg focus:outline-none focus:ring-2 focus:ring-primary"
          aria-label="Notebook name"
          autocomplete="off"
        />
        <FolderPicker id="library-folder" bind:value={folder} />
        <TagInput
          id="library-tags"
          {tags}
          suggestions={allTags(fsStore.store.allFiles)}
          onChange={(t) => (tags = t)}
        />
      {:else if d.kind === "move"}
        <p class="text-content-2">
          Where should <span class="font-semibold text-content-1">{d.file.title}</span> go?
        </p>
        <FolderPicker id="move-folder" bind:value={folder} />
      {:else if d.kind === "tags"}
        <p class="text-content-2">
          Tags for <span class="font-semibold text-content-1">{d.file.title}</span>, to find and
          filter it on the dashboard and in search (Ctrl+K).
        </p>
        <TagInput
          id="notebook-tags"
          {tags}
          suggestions={allTags(fsStore.store.allFiles)}
          onChange={(t) => (tags = t)}
        />
      {:else}
        {#if d.kind === "renameFolder"}
          <p class="text-content-2">
            Every notebook in this folder moves along. Use slashes to nest it,
            like <span class="font-mono">Uni/Physics</span>.
          </p>
        {/if}
        <input
          bind:this={input}
          bind:value={text}
          class="h-12 px-3 rounded-xl bg-base-3 text-lg focus:outline-none focus:ring-2 focus:ring-primary"
          aria-label={d.kind === "rename" ? "Notebook name" : "Folder path"}
          autocomplete="off"
        />
      {/if}
      <div class="flex flex-row justify-end gap-2">
        <button
          type="button"
          class="h-11 px-4 rounded-xl text-content-2 hover:bg-overlay/30 active:scale-95 transition-all"
          onclick={close}
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={busy || (d.kind !== "move" && d.kind !== "tags" && !text.trim())}
          class="h-11 px-4 flex flex-row gap-2 items-center rounded-xl border-2 border-success text-success hover:bg-success hover:text-success-content font-semibold active:scale-95 transition-all disabled:opacity-40 disabled:pointer-events-none"
        >
          <IconCheck size={20} />
          {confirmLabel}
        </button>
      </div>
    </form>
  {/if}
</Overlay>

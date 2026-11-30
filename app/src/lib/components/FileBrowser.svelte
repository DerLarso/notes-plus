<script lang="ts">
  import { fsStore } from "#lib/state/fsStore.svelte.ts";
  import {
    IconArrowUp,
    IconChevronRight,
    IconFolder,
    IconFolderOpen,
    IconGripHorizontal,
    IconHome,
    IconLayoutGrid,
    IconLayoutList,
    IconLayoutSidebar,
    IconNotebook,
    IconPlus,
    IconSortDescending,
    IconTag,
  } from "@tabler/icons-svelte";
  import NoteCard from "./NoteCard.svelte";
  import { contextMenu, contextMenuState } from "#lib/state/contextMenu.svelte.ts";
  import { folderMenu, notebookMenu } from "#lib/library/menus.ts";
  import { openNotebook } from "#lib/library/actions.svelte.ts";
  import { isFile, isFolder, type FolderEntry } from "#lib/util/fileSystem.svelte.ts";
  import { allTags, hasTag } from "#lib/library/tags.ts";
  import {
    loadPrefs,
    parentFolder,
    savePrefs,
    SORT_LABELS,
    sortFiles,
    sortFolderNames,
    type SortKey,
  } from "#lib/library/browser.ts";
  import { draggable, libraryDrag } from "#lib/library/dragDrop.svelte.ts";
  import { newNote } from "#lib/util/notes.svelte.ts";
  import type { File } from "#lib/tauri/bindings.ts";

  /*
   * Notebooks by folder. The breadcrumb shows where you are and every part of
   * it is a button, so moving around is tapping rather than typing a path.
   * Folders and notebooks have context menus (right-click or long-press).
   *
   * Notebooks and folders can be dragged onto folders, breadcrumb parts, the
   * Up button and the folder tree (dragDrop.svelte.ts). The order, grid or
   * list view and the tree are remembered on this device (browser.ts).
   */
  const fs = $derived(fsStore.store);
  const crumbs = $derived(fs.path ? fs.path.split("/") : []);

  function goTo(depth: number) {
    fs.enterPath(crumbs.slice(0, depth).join("/"));
  }

  let prefs = $state(loadPrefs());
  $effect(() => savePrefs($state.snapshot(prefs)));

  const folders = $derived(sortFolderNames(fs.folders));
  const files = $derived(sortFiles(fs.files, prefs.sort));

  /*
   * Tags: a row of every tag in use. Picking one shows the notebooks with it
   * from all folders, instead of the folder view; picking it again goes back.
   */
  const tags = $derived(allTags(fs.allFiles));
  let tag = $state<string>();
  const tagged = $derived(tag ? sortFiles(fs.allFiles.filter((f) => hasTag(f, tag!)), prefs.sort) : []);
  $effect(() => {
    // A tag no notebook carries any more (renamed or removed) ends the filter.
    if (tag && !tags.some((t) => t.toLowerCase() === tag!.toLowerCase())) tag = undefined;
  });

  /** Notebooks in a folder, including its subfolders. */
  function count(folder: FolderEntry): number {
    return folder.content.reduce(
      (n, e) => n + (isFile(e) ? 1 : isFolder(e) ? count(e.Folder) : 0),
      0,
    );
  }

  /** The folder tree: every folder, in order, with its depth. */
  const tree = $derived(
    [...fs.allFolders]
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }))
      .map((path) => ({ path, name: path.slice(path.lastIndexOf("/") + 1), depth: path.split("/").length - 1 })),
  );

  function sortMenu(e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    contextMenuState.show(
      r.left,
      r.bottom + 4,
      (Object.keys(SORT_LABELS) as SortKey[]).map((k) => ({
        label: SORT_LABELS[k] + (prefs.sort === k ? " ✓" : ""),
        icon: IconSortDescending,
        onSelect: () => {
          prefs.sort = k;
        },
      })),
      "Sort by",
    );
  }

  const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

  /** Classes of a drop target: lit while something can be dropped on it. */
  const dropping = (folder: string) =>
    libraryDrag.item && libraryDrag.target === folder ? "ring-2 ring-primary bg-primary/15" : "";

  const tool =
    "h-11 shrink-0 flex flex-row items-center justify-center rounded-xl bg-base-3 text-content-3 hover:text-content-1 transition-all active:scale-95";
</script>

{#snippet row(file: File)}
  <!-- List view: one line per notebook. -->
  <div
    class="group flex flex-row items-center gap-3 p-1.5 pr-2 rounded-xl bg-base-3 hover:bg-overlay/30 transition-all min-w-0"
    use:contextMenu={() => notebookMenu(file)}
    use:draggable={{ item: () => ({ kind: "notebook", file }), grip: false }}
  >
    <button
      class="flex-1 min-w-0 flex flex-row items-center gap-3 text-left active:scale-[0.99] transition-transform"
      onclick={() => openNotebook(file)}
      title={file.title}
    >
      <span class="w-10 h-12 shrink-0 rounded-md overflow-hidden bg-base-1 grid place-items-center">
        {#if file.preview}
          <img src={file.preview} alt="" draggable="false" class="w-full h-full object-contain" />
        {:else}
          <IconNotebook size={20} class="text-primary/70" />
        {/if}
      </span>
      <span class="flex-1 min-w-0 flex flex-col">
        <span class="font-semibold truncate">{file.title}</span>
        {#if file.tags.length}
          <span class="text-xs text-primary truncate">{file.tags.map((t) => `#${t}`).join(" ")}</span>
        {/if}
      </span>
      <span class="hidden sm:block text-sm text-content-3 shrink-0 tabular-nums">
        {dateFormat.format(new Date(Number(prefs.sort === "created" ? file.created_at : file.edited_at) * 1000))}
      </span>
    </button>
    <button
      class="w-9 h-9 grid place-items-center rounded-lg text-content-3 hover:text-content-1 hover:bg-overlay/30 touch-none cursor-grab shrink-0"
      aria-label="Drag {file.title} to a folder"
      title="Drag to a folder"
      use:draggable={{ item: () => ({ kind: "notebook", file }), grip: true }}
    >
      <IconGripHorizontal size={18} />
    </button>
  </div>
{/snippet}

<div class="flex flex-row gap-3 min-w-0">
  {#if prefs.tree && tree.length > 0}
    <!-- The folder tree: any notebook can be dropped on any folder from here. -->
    <nav class="hidden lg:flex flex-col gap-0.5 w-56 shrink-0 p-1.5 rounded-xl bg-base-3 self-start max-h-[70vh] overflow-y-auto" aria-label="Folder tree">
      <button
        class={[
          "h-9 px-2 flex flex-row items-center gap-2 rounded-lg text-left transition-all",
          fs.isRoot ? "font-semibold text-content-1 bg-overlay/20" : "text-content-2 hover:bg-overlay/30",
          dropping(""),
        ]}
        data-drop-folder=""
        onclick={() => fs.goToRoot()}
      >
        <IconHome size={16} class="shrink-0" /> All notebooks
      </button>
      {#each tree as t (t.path)}
        {@const here = fs.path === t.path}
        <button
          class={[
            "h-9 pr-2 flex flex-row items-center gap-2 rounded-lg text-left transition-all min-w-0",
            here ? "font-semibold text-content-1 bg-overlay/20" : "text-content-2 hover:bg-overlay/30",
            dropping(t.path),
          ]}
          style:padding-left="{0.5 + t.depth * 0.9}rem"
          data-drop-folder={t.path}
          onclick={() => fs.enterPath(t.path)}
          title={t.path}
        >
          {#if here}<IconFolderOpen size={16} class="shrink-0 text-primary" />{:else}<IconFolder size={16} class="shrink-0 text-primary/70" />{/if}
          <span class="truncate">{t.name}</span>
        </button>
      {/each}
    </nav>
  {/if}

  <div class="flex-1 min-w-0 flex flex-col gap-3">
    <nav class="flex flex-row items-center gap-1 min-w-0" aria-label="Folder">
      <button
        class={[tool, "w-11 disabled:opacity-30 disabled:pointer-events-none", dropping(parentFolder(fs.path))]}
        onclick={() => fs.goBack()}
        disabled={fs.isRoot}
        data-drop-folder={fs.isRoot ? undefined : parentFolder(fs.path)}
        aria-label="Up one folder"
        title="Up one folder"
      >
        <IconArrowUp />
      </button>
      <div class="flex-1 min-w-0 h-11 px-1 flex flex-row items-center gap-0.5 rounded-xl bg-base-3 overflow-x-auto hide-scrollbars">
        <button
          class={[
            "h-9 px-2 shrink-0 flex flex-row items-center gap-1.5 rounded-lg transition-all",
            crumbs.length === 0 ? "font-semibold text-content-1" : "text-content-3 hover:text-content-1 hover:bg-overlay/30",
            dropping(""),
          ]}
          data-drop-folder=""
          onclick={() => fs.goToRoot()}
          aria-current={crumbs.length === 0 ? "location" : undefined}
        >
          <IconHome size={18} /> All notebooks
        </button>
        {#each crumbs as part, i (i)}
          {@const last = i === crumbs.length - 1}
          {@const path = crumbs.slice(0, i + 1).join("/")}
          <IconChevronRight size={16} class="shrink-0 text-content-3" />
          <button
            class={[
              "h-9 px-2 shrink-0 rounded-lg transition-all",
              last ? "font-semibold text-content-1" : "text-content-3 hover:text-content-1 hover:bg-overlay/30",
              dropping(path),
            ]}
            data-drop-folder={path}
            onclick={() => goTo(i + 1)}
            aria-current={last ? "location" : undefined}
          >
            {part}
          </button>
        {/each}
      </div>
      <button
        class={[tool, "px-3 gap-1.5 text-content-2"]}
        onclick={() => newNote(fs.path || null)}
        title={fs.path ? `New notebook in ${fs.path}` : "New notebook"}
      >
        <IconPlus size={18} /> <span class="hidden sm:inline">New here</span>
      </button>
      <button class={[tool, "w-11"]} onclick={sortMenu} aria-label="Sort by" title="Sort: {SORT_LABELS[prefs.sort]}">
        <IconSortDescending size={20} />
      </button>
      <button
        class={[tool, "w-11"]}
        onclick={() => (prefs.view = prefs.view === "grid" ? "list" : "grid")}
        aria-label={prefs.view === "grid" ? "Show as list" : "Show as grid"}
        title={prefs.view === "grid" ? "Show as list" : "Show as grid"}
      >
        {#if prefs.view === "grid"}<IconLayoutList size={20} />{:else}<IconLayoutGrid size={20} />{/if}
      </button>
      {#if tree.length > 0}
        <button
          class={[tool, "w-11 hidden lg:flex", prefs.tree && "text-primary"]}
          onclick={() => (prefs.tree = !prefs.tree)}
          aria-pressed={prefs.tree}
          aria-label="Folder tree"
          title={prefs.tree ? "Hide the folder tree" : "Show the folder tree"}
        >
          <IconLayoutSidebar size={20} />
        </button>
      {/if}
    </nav>

    {#if tags.length}
      <div class="flex flex-row flex-wrap items-center gap-1.5" role="group" aria-label="Filter by tag">
        <IconTag size={18} class="text-content-3 mr-1" />
        {#each tags as t (t)}
          {@const on = tag?.toLowerCase() === t.toLowerCase()}
          <button
            class={[
              "h-8 px-3 rounded-lg text-sm font-semibold transition-all active:scale-95",
              on ? "bg-primary text-base-1" : "bg-base-3 text-content-2 hover:text-content-1 hover:bg-overlay/30",
            ]}
            aria-pressed={on}
            onclick={() => (tag = on ? undefined : t)}
          >
            #{t}
          </button>
        {/each}
      </div>
    {/if}

    {#if tag}
      {#if prefs.view === "list"}
        <div class="flex flex-col gap-1.5">
          {#each tagged as file (file.path)}{@render row(file)}{/each}
        </div>
      {:else}
        <div class="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-3">
          {#each tagged as file (file.path)}
            <NoteCard {file} canDrag onclick={() => openNotebook(file)} />
          {/each}
        </div>
      {/if}
    {:else}
      <div class={prefs.view === "list" ? "flex flex-col gap-1.5" : "grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-3"}>
        {#each folders as folder (folder.name)}
          {@const path = fs.path ? `${fs.path}/${folder.name}` : folder.name}
          {@const n = count(folder)}
          {@const dragged = libraryDrag.item?.kind === "folder" && libraryDrag.item.path === path}
          <div
            class={["relative group min-w-0 rounded-xl transition-all", dropping(path), dragged && "opacity-40"]}
            data-drop-folder={path}
            data-spring
            use:draggable={{ item: () => ({ kind: "folder", path }), grip: false }}
          >
            <button
              class={[
                "w-full bg-base-3 rounded-xl text-content-2 hover:text-content-1 hover:bg-overlay/30 transition-all active:scale-95 text-left min-w-0",
                prefs.view === "list" ? "flex flex-row items-center gap-3 p-1.5" : "p-2 flex flex-col gap-2",
              ]}
              onclick={() => fs.enterFolder(folder.name)}
              use:contextMenu={() => folderMenu(path, () => fs.enterFolder(folder.name))}
              title={path}
            >
              <div
                class={[
                  "rounded-lg bg-base-1 grid place-items-center shrink-0",
                  prefs.view === "list" ? "w-10 h-12" : "w-full aspect-[3/4]",
                ]}
              >
                <IconFolder size={prefs.view === "list" ? 22 : 40} class="text-primary/80" />
              </div>
              <span class="flex flex-col min-w-0 px-1">
                <span class="font-semibold truncate">{folder.name}</span>
                <span class="text-xs text-content-3">{n} notebook{n === 1 ? "" : "s"}</span>
              </span>
            </button>
            <button
              class={[
                "absolute w-8 h-8 grid place-items-center rounded-lg bg-base-1/80 text-content-3 hover:text-content-1 shadow-sm touch-none cursor-grab transition-all opacity-0 group-hover:opacity-100 focus:opacity-100 [@media(hover:none)]:opacity-100",
                prefs.view === "list" ? "right-2 top-1/2 -translate-y-1/2" : "top-3 left-1/2 -translate-x-1/2",
              ]}
              aria-label="Drag folder {folder.name}"
              title="Drag into another folder"
              use:draggable={{ item: () => ({ kind: "folder", path }), grip: true }}
            >
              <IconGripHorizontal size={16} />
            </button>
          </div>
        {/each}
        {#if prefs.view === "list"}
          {#each files as file (file.path)}{@render row(file)}{/each}
        {:else}
          {#each files as file (file.path)}
            <NoteCard {file} canDrag onclick={() => openNotebook(file)} />
          {/each}
        {/if}
      </div>
      {#if folders.length === 0 && files.length === 0}
        <p class="text-content-3 text-center py-6">
          {fs.isRoot ? "No notebooks yet. Create one with New Notebook." : "This folder is empty."}
        </p>
      {/if}
    {/if}
  </div>
</div>

<!-- What is being dragged, under the pointer. -->
{#if libraryDrag.item}
  {@const it = libraryDrag.item}
  <div
    class="fixed z-[60] pointer-events-none -translate-x-1/2 -translate-y-[130%] flex flex-row items-center gap-2 px-3 h-10 rounded-xl bg-base-1/95 shadow-xl border border-content-1/10 font-semibold max-w-64"
    style:left="{libraryDrag.x}px"
    style:top="{libraryDrag.y}px"
  >
    {#if it.kind === "folder"}<IconFolder size={18} class="text-primary shrink-0" />{:else}<IconNotebook size={18} class="text-primary shrink-0" />{/if}
    <span class="truncate">{it.kind === "folder" ? it.path.slice(it.path.lastIndexOf("/") + 1) : it.file.title}</span>
    {#if libraryDrag.target !== undefined}
      <span class="text-content-3 font-normal shrink-0">→ {libraryDrag.target || "All notebooks"}</span>
    {/if}
  </div>
{/if}

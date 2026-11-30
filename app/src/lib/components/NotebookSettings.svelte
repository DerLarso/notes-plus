<script lang="ts">
  import { contentManager } from "#lib/state/contentManager.svelte.ts";
  import { overlayManager } from "#lib/state/overlayManager.svelte.ts";
  import { IconFileExport, IconPin, IconPinFilled } from "@tabler/icons-svelte";
  import { tabManager } from "#lib/state/tabManager.svelte.ts";
  import { isPinned, setPinned } from "#lib/library/actions.svelte.ts";
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import Input from "./Input.svelte";
  import Overlay from "./Overlay.svelte";
  import FolderPicker from "./FolderPicker.svelte";
  import TagInput from "./TagInput.svelte";
  import { allTags, normalizeTags } from "#lib/library/tags.ts";
  import { fsStore } from "#lib/state/fsStore.svelte.ts";

  let visible = $derived(overlayManager.open === "notebook-settings");
  const tab = $derived(tabManager.tab);
  const pinned = $derived(!!tab?.path && isPinned(tab.path));
  const secondary =
    "border-2 flex flex-row gap-2 items-center justify-center w-full border-content-1/10 text-content-2 hover:bg-overlay/30 hover:text-content-1 p-3 rounded-xl font-semibold transition-all active:scale-95 disabled:opacity-40 disabled:pointer-events-none";

  let titleSnapshot = $state(contentManager.title);

  $effect(() => {
    contentManager.id;

    titleSnapshot = contentManager.title;
  });

  function handleTitleBlur() {
    titleSnapshot = titleSnapshot.trim();

    if (titleSnapshot.length > 0) {
      contentManager.title = titleSnapshot;
      // tabManager.current = contentManager.export();
    } else {
      titleSnapshot = contentManager.title;
    }
  }
</script>

<Overlay
  closeCb={() => {
    overlayManager.close();
  }}
  {visible}
  title="Notebook Settings"
>
  <div class="flex flex-col gap-2">
    <Input
      label="Notebook Title"
      id="notebook-title"
      bind:value={titleSnapshot}
      onBlur={handleTitleBlur}
      placeholder="Creativity"
    />
  </div>

  <FolderPicker
    id="folder-picker-notebook"
    bind:value={contentManager.folder}
  />

  <TagInput
    id="notebook-settings-tags"
    tags={contentManager.tags}
    suggestions={allTags(fsStore.store.allFiles)}
    onChange={(t) => (contentManager.tags = normalizeTags(t))}
  />

  <button
    class="border-2 flex flex-row gap-2 items-center justify-center w-full border-primary text-primary hover:bg-primary hover:text-base-1 p-3 rounded-xl font-bold tracking-wider transition-all active:scale-95"
    onclick={() => {
      overlayManager.close();
      goto(resolve("/export/[id]", { id: contentManager.id }));
    }}
  >
    <IconFileExport /> Export…
  </button>
  <button
    class={secondary}
    disabled={!tab?.path}
    title={tab?.path ? undefined : "Save the notebook first"}
    onclick={() => tab?.path && setPinned(tab.path, !pinned)}
  >
    {#if pinned}<IconPinFilled /> Unpin{:else}<IconPin /> Pin to Home{/if}
  </button>
</Overlay>

<script lang="ts">
  import { IconDeviceFloppy } from "@tabler/icons-svelte";
  import Switch from "#lib/components/Switch.svelte";
  import { settingsStore, updateSettings } from "#lib/state/settingsStore.svelte.ts";
</script>

<div class="flex flex-col gap-4 p-4 rounded-xl bg-base-2">
  <h3 class="text-xl flex flex-row gap-2 items-center font-semibold">
    <IconDeviceFloppy /> Saving
  </h3>
  <div class="flex gap-4 flex-col">
    <Switch
      id="autosave"
      label="Save automatically"
      description="Saves open notes a moment after you stop writing. New notes are saved into your notebooks folder. Turn this off to save only with Ctrl+S or the save button on the tab."
      checked={settingsStore.store.autosave}
      onChange={(v) => updateSettings({ autosave: v })}
    />
    <Switch
      id="prompt-save-external"
      label="Offer to save external notebooks to the library"
      description="When you open a .rnpf file from outside your library (e.g. Downloads, drag and drop, or Open with), open the “Save to library…” dialog right away. Off: show a banner in the editor instead."
      checked={settingsStore.store.prompt_save_external}
      onChange={(v) => updateSettings({ prompt_save_external: v })}
    />
  </div>
</div>

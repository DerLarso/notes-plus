<script lang="ts">
  import { openUrl } from "@tauri-apps/plugin-opener";
  import { IconBrandGithub, IconCheck, IconCopy, IconInfoCircle } from "@tabler/icons-svelte";
  import { appVersion, COMMIT, debugInfo, DEV_BUILD } from "#lib/util/buildInfo.ts";

  const REPO = "https://github.com/RedCrafter07/notes-plus";
  const cleanCommit = COMMIT.replace(/-dirty$/, "");

  let copied = $state(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(await debugInfo());
      copied = true;
      setTimeout(() => (copied = false), 2000);
    } catch {
      /* clipboard not available */
    }
  }
</script>

<div class="flex flex-col gap-4 p-4 rounded-xl bg-base-2">
  <h3 class="text-xl flex flex-row gap-2 items-center font-semibold">
    <IconInfoCircle /> About
  </h3>
  <div class="flex flex-col gap-1">
    <span class="text-2xl font-semibold">RedNotes Plus</span>
    <span class="text-content-2">A free, offline, stylus-first notes app.</span>
  </div>
  <dl class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 w-fit select-text">
    <dt class="text-content-3">Version</dt>
    <dd class="font-mono">{#await appVersion() then v}{v}{/await}</dd>
    <dt class="text-content-3">Commit</dt>
    <dd class="font-mono">
      {#if cleanCommit === "unknown"}
        unknown
      {:else}
        <button
          class="text-primary hover:underline"
          title="Show this commit on GitHub"
          onclick={() => openUrl(`${REPO}/commit/${cleanCommit}`)}
        >
          {COMMIT}
        </button>
      {/if}
    </dd>
    <dt class="text-content-3">Build</dt>
    <dd>{DEV_BUILD ? "Development" : "Release"}</dd>
  </dl>
  <div class="flex flex-row flex-wrap gap-2">
    <button
      class="h-11 px-4 flex flex-row gap-2 items-center rounded-xl border-2 border-primary text-primary hover:bg-primary hover:text-base-1 font-semibold active:scale-95 transition-all"
      title="Version, commit, system and webview, for a bug report"
      onclick={copy}
    >
      {#if copied}<IconCheck size={20} /> Copied{:else}<IconCopy size={20} /> Copy debug info{/if}
    </button>
    <button
      class="h-11 px-4 flex flex-row gap-2 items-center rounded-xl border-2 border-content-1/15 text-content-1 hover:bg-overlay/30 active:scale-95 transition-all"
      onclick={() => openUrl(REPO)}
    >
      <IconBrandGithub size={20} /> Source code
    </button>
  </div>
</div>

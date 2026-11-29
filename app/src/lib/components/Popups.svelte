<script lang="ts">
  import { popupManager } from "#lib/state/popupManager.svelte.ts";
  import { IconX } from "@tabler/icons-svelte";
  import { expoInOut } from "svelte/easing";
  import { fly } from "svelte/transition";

  let currentPopup = $derived(popupManager.currentPopup);
</script>

<div class="pointer-events-none top-4 left-4 absolute z-70">
  {#if currentPopup}
    <div
      data-ui="true"
      in:fly={{
        y: 20,
        duration: 300,
        easing: expoInOut,
        opacity: 0,
      }}
      out:fly={{
        y: -20,
        duration: 300,
        easing: expoInOut,
        opacity: 0,
      }}
      class={[
        {
          "bg-destructive/85 text-destructive-content":
            currentPopup.type === "destructive",
          "bg-info/85 text-info-content": currentPopup.type === "info",
          "bg-success/85 text-success-content": currentPopup.type === "success",
          "bg-warning/85 text-warning-content": currentPopup.type === "warning",
        },
        "px-3 py-2 rounded-xl backdrop-blur-md shadow-lg border border-content-1/10 flex flex-col gap-1 pointer-events-auto w-max max-w-[calc(100vw-2rem)] h-max",
      ]}
    >
      {#if currentPopup.title}
        <div class="flex flex-row gap-4 items-center justify-between w-full">
          <h3 class="font-semibold">{currentPopup.title}</h3>
          <button
            class="opacity-75 hover:opacity-100 transition-all aspect-square"
            onclick={() => {
              popupManager.remove();
            }}
          >
            <IconX />
          </button>
        </div>
        <p>{currentPopup.message}</p>
      {:else}
        <div class="flex flex-row gap-4 items-center justify-between w-full">
          <p class="flex-1">{currentPopup.message}</p>
          <button
            class="opacity-75 hover:opacity-100 transition-all aspect-square"
            onclick={() => {
              popupManager.remove();
            }}
          >
            <IconX />
          </button>
        </div>
      {/if}
    </div>
  {/if}
</div>

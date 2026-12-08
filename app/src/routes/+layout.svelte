<script lang="ts">
  import "@fontsource-variable/funnel-display/wght.css";
  import "@fontsource-variable/funnel-sans/wght.css";
  import "../app.css";
  import "../mocha.css";
  import { onMount } from "svelte";
  import { channel } from "#lib/platform/index.ts";
  import AppShell from "#lib/components/AppShell.svelte";
  import { AUDIENCE } from "#lib/present/protocol.ts";
  import { installPageZoomGuard, resetPageZoom } from "#lib/util/pageZoomGuard.ts";

  const { children } = $props();

  onMount(() => {
    const dismiss = (window as unknown as { __dismissSplash?: () => void }).__dismissSplash;
    if (dismiss) dismiss();
    else document.getElementById("app-splash")?.remove();
  });

  // Every window, the audience and consent ones included: none may zoom the page.
  onMount(() => installPageZoomGuard());
  // A zoom made while the splash was up is undone once the app is there.
  onMount(() => resetPageZoom());

  /*
   * The presenter-mode audience window loads the same app at /present. It
   * must not run the app shell (startup, tabs, autosave, quit-on-close), so
   * it renders only its page.
   */
  const label = channel.label();
  const audience = label === AUDIENCE;
  // The plugin consent window (`plugins.rs`) must never run the shell
  // either: the shell is what loads plugins.
  const bare = audience || label === "plugin-consent";
</script>

{#if bare}
  {@render children()}
{:else}
  <AppShell>{@render children()}</AppShell>
{/if}

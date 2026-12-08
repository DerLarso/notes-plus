<script lang="ts">
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import {
    IconCheck,
    IconCopy,
    IconDownload,
    IconEye,
    IconLogout,
    IconPencil,
    IconShare,
    IconUserOff,
  } from "@tabler/icons-svelte";
  import Overlay from "#lib/components/Overlay.svelte";
  import { libraryDialog } from "#lib/library/actions.svelte.ts";
  import { commands } from "#lib/platform/index.ts";
  import { overlayManager } from "#lib/state/overlayManager.svelte.ts";
  import { popupManager } from "#lib/state/popupManager.svelte.ts";
  import { tabManager } from "#lib/state/tabManager.svelte.ts";
  import type { RoomRole } from "#lib/tauri/bindings.ts";
  import { COLLAB_OVERLAY, collabManager } from "./collabManager.svelte.ts";
  import { qrCodeSvg } from "./qr";

  const open = $derived(overlayManager.has(COLLAB_OVERLAY));
  const activeTab = $derived(tabManager.tab);

  let mode = $state<"live" | "share">("live");
  let inviteRole = $state<RoomRole>("editor");
  let joinInput = $state("");
  let receiveInput = $state("");
  /** Which ticket was just copied, to say so on its button for a moment. */
  let copied = $state<"live" | "share" | null>(null);
  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  /** The peer whose removal is waiting for confirmation. */
  let removing = $state<string | null>(null);

  const liveQr = $derived(collabManager.session ? qrCodeSvg(collabManager.session.ticket) : null);
  // A ticket made for another notebook is not shown under this one.
  const shareShown = $derived(
    collabManager.shareTicket && collabManager.shareTicket.noteId === activeTab?.note.meta.id
      ? collabManager.shareTicket
      : null,
  );
  const shareQr = $derived(shareShown ? qrCodeSvg(shareShown.ticket) : null);

  // A timer left running after the dialog closes would reset a later copy.
  $effect(() => () => clearTimeout(copyTimer));

  function close() {
    overlayManager.close();
  }

  async function copyTicket(text: string, which: "live" | "share") {
    const res = await commands.copyText(text);
    if (res.status === "ok") {
      copied = which;
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => (copied = null), 1500);
    } else {
      popupManager.add({ type: "destructive", message: `Could not copy ticket: ${res.error}` });
    }
  }

  async function startSession() {
    if (!activeTab) return;
    await collabManager.hostRoom(activeTab, inviteRole);
  }

  async function handleJoin() {
    if (!joinInput.trim() || collabManager.joining) return;
    const tab = await collabManager.joinRoom(joinInput);
    if (tab) {
      joinInput = "";
      close();
      await goto(resolve("/edit/[id]", { id: tab.note.meta.id }));
    }
  }

  async function handleReceive() {
    if (!receiveInput.trim() || collabManager.receiving) return;
    const tab = await collabManager.receiveNotebook(receiveInput);
    if (tab) {
      receiveInput = "";
      close();
      await goto(resolve("/edit/[id]", { id: tab.note.meta.id }));
    }
  }
</script>

<Overlay visible={open} closeCb={close} title="Collaborate" minHeight>
  <div class="flex flex-row gap-1 p-1 rounded-xl bg-base-2">
    <button
      type="button"
      class={[
        "flex-1 h-9 rounded-lg text-sm font-semibold transition-all active:scale-95",
        mode === "live"
          ? "bg-primary text-base-1"
          : "text-content-2 hover:text-content-1 hover:bg-overlay/30",
      ]}
      onclick={() => (mode = "live")}
    >
      Live session
    </button>
    <button
      type="button"
      class={[
        "flex-1 h-9 rounded-lg text-sm font-semibold transition-all active:scale-95",
        mode === "share"
          ? "bg-primary text-base-1"
          : "text-content-2 hover:text-content-1 hover:bg-overlay/30",
      ]}
      onclick={() => (mode = "share")}
    >
      Receive / share notebook
    </button>
  </div>

  {#if mode === "live"}
    {#if collabManager.session}
      <div class="flex flex-col gap-3 p-4 rounded-xl bg-base-2">
        <div class="flex flex-row items-center justify-between gap-2">
          <div class="flex flex-col">
            <span class="font-semibold">
              {collabManager.disconnected
                ? "Session disconnected"
                : collabManager.session.isHost
                  ? "Hosting session"
                  : "Connected to session"}
            </span>
            {#if collabManager.disconnected}
              <span class="text-xs text-warning">Leave and rejoin to continue.</span>
            {:else}
              <span class="text-xs text-content-3">
                {#if collabManager.session.isHost}
                  {collabManager.session.role === "viewer" ? "Guests: view-only" : "Guests: can edit"}
                {:else}
                  {collabManager.isViewOnly ? "View-only access" : "Editing enabled"}
                {/if}
                · {collabManager.peerList.length} peer{collabManager.peerList.length === 1 ? "" : "s"} online
              </span>
            {/if}
          </div>
          <button
            type="button"
            class="h-9 px-3 flex flex-row items-center gap-1.5 rounded-xl text-sm font-semibold text-destructive hover:bg-destructive/10 active:scale-95 transition-all"
            onclick={() => collabManager.leaveRoom()}
          >
            <IconLogout size={16} /> Leave
          </button>
        </div>

        {#if collabManager.session.isHost && collabManager.session.startedEditable}
          <div class="flex flex-row gap-2" role="radiogroup" aria-label="Session guest access">
            <button
              type="button"
              role="radio"
              aria-checked={collabManager.session.role === "editor"}
              class={[
                "flex-1 h-9 px-3 flex flex-row items-center justify-center gap-1.5 rounded-xl text-xs font-semibold active:scale-95 transition-all",
                collabManager.session.role === "editor"
                  ? "bg-primary text-base-1"
                  : "bg-base-1 text-content-2 hover:bg-overlay/30",
              ]}
              onclick={() => collabManager.setRoomRole("editor")}
            >
              <IconPencil size={14} /> Guests can edit
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={collabManager.session.role === "viewer"}
              class={[
                "flex-1 h-9 px-3 flex flex-row items-center justify-center gap-1.5 rounded-xl text-xs font-semibold active:scale-95 transition-all",
                collabManager.session.role === "viewer"
                  ? "bg-primary text-base-1"
                  : "bg-base-1 text-content-2 hover:bg-overlay/30",
              ]}
              onclick={() => collabManager.setRoomRole("viewer")}
            >
              <IconEye size={14} /> Restrict all to view-only
            </button>
          </div>
        {/if}

        {#if collabManager.peerList.length > 0}
          <div class="flex flex-col gap-1.5">
            <span class="text-xs font-semibold text-content-3 uppercase tracking-wider">
              Connected peers
            </span>
            {#each collabManager.peerList as peer (peer.peerId)}
              {@const effRole = collabManager.peerEffectiveRole(peer.peerId)}
              <div class="flex flex-row items-center gap-2 px-3 py-2 rounded-xl bg-base-1">
                <span
                  class="w-2.5 h-2.5 rounded-full shrink-0"
                  style:background={peer.color}
                ></span>
                <span class="flex-1 min-w-0 truncate text-sm font-medium">{peer.name}</span>
                {#if removing === peer.peerId}
                  <span class="min-w-0 truncate text-sm text-content-2">Remove {peer.name}?</span>
                  <button
                    type="button"
                    class="h-9 px-3 rounded-xl text-sm text-content-2 hover:bg-overlay/30 active:scale-95 transition-all"
                    onclick={() => (removing = null)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    class="h-9 px-3 rounded-xl text-sm font-semibold border-2 border-destructive text-destructive hover:bg-destructive hover:text-destructive-content active:scale-95 transition-all"
                    onclick={() => {
                      removing = null;
                      void collabManager.kickPeer(peer.peerId);
                    }}
                  >
                    Remove
                  </button>
                {:else}
                  <span class="text-xs text-content-3">
                    {effRole === "viewer" ? "View-only" : "Editor"}
                  </span>
                  {#if collabManager.session.isHost}
                    {#if collabManager.session.startedEditable && collabManager.session.role === "editor"}
                      <button
                        type="button"
                        class="w-9 h-9 grid place-items-center rounded-lg text-content-2 hover:text-content-1 hover:bg-overlay/30 active:scale-90 transition-all"
                        title={effRole === "viewer" ? "Allow editing" : "Restrict to view-only"}
                        aria-label={effRole === "viewer" ? `Allow ${peer.name} to edit` : `Restrict ${peer.name} to view-only`}
                        onclick={() =>
                          collabManager.setPeerRole(
                            peer.peerId,
                            effRole === "viewer" ? "editor" : "viewer",
                          )}
                      >
                        {#if effRole === "viewer"}
                          <IconPencil size={16} />
                        {:else}
                          <IconEye size={16} />
                        {/if}
                      </button>
                    {/if}
                    <button
                      type="button"
                      class="w-9 h-9 grid place-items-center rounded-lg text-content-2 hover:text-destructive hover:bg-destructive/10 active:scale-90 transition-all"
                      title="Remove peer from session"
                      aria-label={`Remove ${peer.name} from session`}
                      onclick={() => (removing = peer.peerId)}
                    >
                      <IconUserOff size={16} />
                    </button>
                  {/if}
                {/if}
              </div>
            {/each}
          </div>
        {/if}

        {#if liveQr}
          <div class="mx-auto w-48 h-48 rounded-xl overflow-hidden bg-white p-2">
            <!-- eslint-disable-next-line svelte/no-at-html-tags -->
            {@html liveQr}
          </div>
        {/if}

        <div class="flex flex-row gap-2 items-center">
          <input
            type="text"
            readonly
            value={collabManager.session.ticket}
            aria-label="Room ticket"
            class="flex-1 min-w-0 h-10 px-3 rounded-xl bg-base-1 text-xs font-mono text-content-2 border border-content-1/10"
          />
          <button
            type="button"
            class="h-10 px-3 flex flex-row items-center gap-1.5 rounded-xl bg-primary text-base-1 text-sm font-semibold active:scale-95 transition-all"
            onclick={() => copyTicket(collabManager.session!.ticket, "live")}
          >
            {#if copied === "live"}<IconCheck size={16} /> Copied{:else}<IconCopy size={16} /> Copy{/if}
          </button>
        </div>
      </div>
    {:else}
      {#if activeTab}
        <div class="flex flex-col gap-3 p-4 rounded-xl bg-base-2">
          <span class="font-semibold">Host “{activeTab.note.meta.title || "Notebook"}”</span>
          <p class="text-sm text-content-2">
            Connects directly over QUIC on LAN with end-to-end encryption and automatic relay fallback.
          </p>
          <div class="flex flex-row gap-2" role="radiogroup" aria-label="Guest permissions">
            <button
              type="button"
              role="radio"
              aria-checked={inviteRole === "editor"}
              class={[
                "flex-1 h-10 px-3 flex flex-row items-center justify-center gap-2 rounded-xl text-sm font-semibold active:scale-95 transition-all",
                inviteRole === "editor"
                  ? "bg-primary text-base-1"
                  : "bg-base-1 text-content-2 hover:bg-overlay/30",
              ]}
              onclick={() => (inviteRole = "editor")}
            >
              <IconPencil size={16} /> Can edit
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={inviteRole === "viewer"}
              class={[
                "flex-1 h-10 px-3 flex flex-row items-center justify-center gap-2 rounded-xl text-sm font-semibold active:scale-95 transition-all",
                inviteRole === "viewer"
                  ? "bg-primary text-base-1"
                  : "bg-base-1 text-content-2 hover:bg-overlay/30",
              ]}
              onclick={() => (inviteRole = "viewer")}
            >
              <IconEye size={16} /> View-only
            </button>
          </div>
          <button
            type="button"
            disabled={collabManager.hosting}
            class="h-10 px-4 rounded-xl bg-primary text-base-1 font-semibold active:scale-95 transition-all disabled:opacity-45 disabled:cursor-not-allowed"
            onclick={startSession}
          >
            {collabManager.hosting ? "Starting…" : "Start live session"}
          </button>
        </div>
      {/if}

      <form
        class="flex flex-col gap-3 p-4 rounded-xl bg-base-2"
        onsubmit={(e) => {
          e.preventDefault();
          void handleJoin();
        }}
      >
        <span class="font-semibold">Join a session</span>
        <div class="flex flex-row gap-2">
          <input
            type="text"
            bind:value={joinInput}
            placeholder="Paste rnp-room:… ticket"
            aria-label="Room ticket to join"
            class="flex-1 min-w-0 h-10 px-3 rounded-xl bg-base-1 text-sm font-mono border-2 border-transparent focus:border-primary focus:outline-none"
          />
          <button
            type="submit"
            disabled={collabManager.joining || !joinInput.trim()}
            class="h-10 px-4 rounded-xl bg-primary text-base-1 font-semibold active:scale-95 transition-all disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {collabManager.joining ? "Joining…" : "Join"}
          </button>
        </div>
      </form>
    {/if}
  {:else}
    <form
      class="flex flex-col gap-3 p-4 rounded-xl bg-base-2"
      onsubmit={(e) => {
        e.preventDefault();
        void handleReceive();
      }}
    >
      <span class="font-semibold">Receive a notebook</span>
      <div class="flex flex-row gap-2">
        <input
          type="text"
          bind:value={receiveInput}
          placeholder="Paste rnp-share:… ticket"
          aria-label="Share ticket to receive"
          class="flex-1 min-w-0 h-10 px-3 rounded-xl bg-base-1 text-sm font-mono border-2 border-transparent focus:border-primary focus:outline-none"
        />
        <button
          type="submit"
          disabled={collabManager.receiving || !receiveInput.trim()}
          class="h-10 px-4 flex flex-row items-center gap-1.5 rounded-xl bg-primary text-base-1 font-semibold active:scale-95 transition-all disabled:opacity-45 disabled:cursor-not-allowed"
        >
          <IconDownload size={16} /> {collabManager.receiving ? "Receiving…" : "Receive"}
        </button>
      </div>
    </form>

    {#if activeTab}
      <div class="flex flex-col gap-3 p-4 rounded-xl bg-base-2">
        <span class="font-semibold">Send “{activeTab.note.meta.title || "Notebook"}”</span>
        <p class="text-sm text-content-2">
          Choose which pages and metadata to include, then save a copy or generate a peer-to-peer ticket.
        </p>
        <button
          type="button"
          class="h-10 px-4 flex flex-row items-center justify-center gap-2 rounded-xl bg-primary text-base-1 font-semibold active:scale-95 transition-all"
          onclick={() => {
            if (!activeTab) return;
            close();
            libraryDialog.current = { kind: "share", tab: activeTab };
          }}
        >
          <IconShare size={18} /> Open Share .rnpf…
        </button>

        {#if shareShown}
          {#if shareQr}
            <div class="mx-auto w-48 h-48 rounded-xl overflow-hidden bg-white p-2">
              <!-- eslint-disable-next-line svelte/no-at-html-tags -->
              {@html shareQr}
            </div>
          {/if}
          <div class="flex flex-row gap-2 items-center">
            <input
              type="text"
              readonly
              value={shareShown.ticket}
              aria-label="Share ticket"
              class="flex-1 min-w-0 h-10 px-3 rounded-xl bg-base-1 text-xs font-mono text-content-2 border border-content-1/10"
            />
            <button
              type="button"
              class="h-10 px-3 flex flex-row items-center gap-1.5 rounded-xl bg-primary text-base-1 text-sm font-semibold active:scale-95 transition-all"
              onclick={() => copyTicket(shareShown!.ticket, "share")}
            >
              {#if copied === "share"}<IconCheck size={16} /> Copied{:else}<IconCopy size={16} /> Copy{/if}
            </button>
          </div>
        {/if}
      </div>
    {/if}
  {/if}
</Overlay>

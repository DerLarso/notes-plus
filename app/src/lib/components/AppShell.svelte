<script lang="ts">
  import { onMount } from "svelte";
  import { updater } from "#lib/library/updater.svelte.ts";
  import { goto } from "$app/navigation";
  import { resolve } from "$app/paths";
  import { commands, events, type OpenData } from "#lib/tauri/bindings.ts";
  import { timeout } from "#lib/util/timeout.ts";
  import { overlayManager } from "#lib/state/overlayManager.svelte.ts";
  import Modals from "./Modals.svelte";
  import { popupManager } from "#lib/state/popupManager.svelte.ts";
  import ErrorPanel from "./ErrorPanel.svelte";
  import NotebookDialogs from "./NotebookDialogs.svelte";
  import VersionHistory from "./VersionHistory.svelte";
  import CropDialog from "./CropDialog.svelte";
  import { cropDialog } from "#lib/editor/state/cropDialog.svelte.ts";
  import ContextMenu from "./ContextMenu.svelte";
  import Tabs from "#lib/components/Tabs.svelte";
  import { closeWindow, tabManager } from "#lib/state/tabManager.svelte.ts";
  import { newNote, openNotes } from "#lib/util/notes.svelte.ts";
  import Popups from "#lib/components/Popups.svelte";
  import NotificationCenter from "#lib/components/NotificationCenter.svelte";
  import { settingsStore } from "#lib/state/settingsStore.svelte.ts";
  import { titleBar } from "#lib/state/titleBar.svelte.ts";
  import { defaultsStore } from "#lib/state/defaultsStore.svelte.ts";
  import { listenAll } from "#lib/util/listeners.ts";
  import { getCurrentWindow } from "@tauri-apps/api/window";
  import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
  import { jotStore } from "#lib/state/jotStore.svelte.ts";
  import { linkedNotes } from "#lib/state/linkedNotes.svelte.ts";
  import { handleDialog } from "#lib/util/dialog.ts";
  import QuickOpen from "#lib/palette/QuickOpen.svelte";
  import { palette } from "#lib/palette/palette.svelte.ts";
  import { cycleTab, reopenClosedTab, switchTab } from "#lib/util/notes.svelte.ts";
  import DropOverlay from "#lib/components/DropOverlay.svelte";
  import { handleDroppedFiles } from "#lib/editor/import/drop.ts";
  import { useAutosave } from "#lib/editor/autosave.svelte.ts";
  import { saveTab } from "#lib/editor/handleSave.svelte.ts";
  import { clearTextLayouts } from "#lib/editor/text.ts";
  import { clearTextBounds } from "#lib/editor/blocks.ts";
  import { textEditor } from "#lib/editor/state/textEditor.svelte.ts";
  import { invalidateInk } from "#lib/editor/render/scheduler.ts";
  import { enablePenWindowDrag } from "#lib/util/penWindowDrag.ts";

  const { children } = $props();

  useAutosave();

  // Errors outside rendering (e.g. a failed async action behind a button)
  // never reach a <svelte:boundary>. Say so instead of failing silently.
  onMount(() => {
    let last = "";
    let lastAt = 0;
    const report = (reason: unknown) => {
      console.error(reason);
      const message = reason instanceof Error ? reason.message : String(reason);
      // The same error in a burst (e.g. per pointer move) is shown once.
      if (message === last && Date.now() - lastAt < 3000) return;
      last = message;
      lastAt = Date.now();
      popupManager.add({ type: "destructive", message: `Something went wrong: ${message}` });
    };
    const onRejection = (e: PromiseRejectionEvent) => report(e.reason);
    const onError = (e: ErrorEvent) => report(e.error ?? e.message);
    window.addEventListener("unhandledrejection", onRejection);
    window.addEventListener("error", onError);
    return () => {
      window.removeEventListener("unhandledrejection", onRejection);
      window.removeEventListener("error", onError);
    };
  });

  /*
   * App-wide shortcuts: quick open (Ctrl+K / Ctrl+P) and tabs (Ctrl+Tab,
   * Ctrl+Shift+Tab, Ctrl+1-9 with 9 the last, Ctrl+W, Ctrl+Shift+T) and settings (Ctrl+,). The
   * editor's own shortcuts live in editor/shortcuts.svelte.ts.
   */
  $effect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.metaKey) return;
      const key = e.key.toLowerCase();
      const n = tabManager.tabs.length;
      if (key === "k" || key === "p") palette.toggle();
      else if (e.key === "Tab") cycleTab(e.shiftKey ? -1 : 1);
      else if (/^[1-9]$/.test(e.key) && n) switchTab(e.key === "9" ? n - 1 : Number(e.key) - 1);
      else if (key === "w" && !e.shiftKey && tabManager.activeTab !== -1) tabManager.remove(tabManager.activeTab);
      else if (key === "t" && e.shiftKey) reopenClosedTab();
      else if (e.key === ",") goto(resolve("/(dashboard)/settings"));
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Text is measured with the note font; re-measure once it has loaded.
  onMount(() => {
    document.fonts?.ready.then(() => {
      clearTextLayouts();
      clearTextBounds();
      invalidateInk();
    });
  });

  onMount(() => {
    // Window-scoped: a plain `listen` also hears events Rust sends to other
    // windows (`emit_to`), so a file dropped on one would open in every one.
    const win = getCurrentWebviewWindow();
    const listeners = listenAll(
      events.open(win).listen((e) => openNote(e.payload)),
      events.droppedFiles(win).listen((e) => handleDroppedFiles(e.payload)),
      events.settingsUpdate(win).listen((e) => {
        settingsStore.store = e.payload;
      }),
      linkedNotes.init(),
      jotStore.listen(),
    );

    (async () => {
      // Listening first: ready() emits the files passed on the command line.
      await listeners.ready;
      await timeout(50);
      // Settings first, so the tab bar matches the window's title bar (which
      // the backend created from the same setting) before ready() shows it.
      settingsStore.store = await commands.getSettings();
      titleBar.init();
      await commands.ready();
      defaultsStore.store = await commands.getDefaults();
      await jotStore.load();
      await updater.init();
    })();

    return listeners.stop;
  });

  // Follow the title bar setting when it is changed at runtime.
  $effect(() => {
    titleBar.follow(settingsStore.store.system_title_bar);
  });

  $effect(() => {
    const keydownEvent = async (e: KeyboardEvent) => {
      if (e.key == "Escape") {
        if (cropDialog.current) {
          cropDialog.close();
          return;
        }
        if (overlayManager.open !== undefined) {
          overlayManager.close();
          return;
        }
      }

      if (!e.ctrlKey) return;
      const key = e.key.toLowerCase();
      if (key === "q") {
        e.preventDefault();
        await quit();
      } else if (key === "j") {
        e.preventDefault();
        overlayManager.setOpen("jotDown");
      } else if (key === "o") {
        e.preventDefault();
        const data = await commands.openNotesDialog();

        openNotes(data);
      } else if (key === "n" && e.shiftKey) {
        e.preventDefault();
        await commands.openInNewWindow(null);
      } else if (key === "n") {
        e.preventDefault();
        await newNote();
      }
    };
    const contextMenuEvent = (e: PointerEvent) => e.preventDefault();

    // We use capture: true to ensure it catches the event before anything else
    document.addEventListener("contextmenu", contextMenuEvent, {
      capture: true,
    });
    document.addEventListener("keydown", keydownEvent);
    const stopPenDrag = enablePenWindowDrag();

    const listeners = listenAll(
      getCurrentWindow().onCloseRequested(async (e) => {
        e.preventDefault();
        await quit();
      }),
      events.dialogEvent(getCurrentWebviewWindow()).listen((e) => handleDialog(e.payload)),
    );

    return () => {
      document.removeEventListener("keydown", keydownEvent);
      stopPenDrag();
      document.removeEventListener("contextmenu", contextMenuEvent, {
        capture: true,
      });
      listeners.stop();
    };
  });

  async function quit() {
    textEditor.commit();
    await jotStore.save();

    // Wait for any saves already in flight so we don't drop them or exit mid-write.
    await Promise.all(tabManager.tabs.map((t) => t.savePromise).filter(Boolean));

    if (settingsStore.store.autosave)
      await Promise.all(
        tabManager.tabs.filter((t) => t.unsaved && !t.unfiled).map((t) => saveTab(t, { silent: true })),
      );

    if (tabManager.tabs.some((t) => t.unsaved)) {
      overlayManager.setOpen("close-unsaved");
      return;
    }

    await closeWindow();
  }

  /** A file dropped on the window or passed on the command line. */
  function openNote(data: OpenData) {
    openNotes([data]);
  }
</script>

<div class="h-screen bg-base-3 text-content-1">
  <DropOverlay />
  <QuickOpen />
  <Modals />
  <NotebookDialogs />
  <VersionHistory />
  <CropDialog />
  <ContextMenu />
  <div class="flex flex-col h-full">
    <Tabs />
    <div class="flex-1 relative min-h-0">
      <div class="h-full overflow-y-auto">
        <svelte:boundary onerror={(e) => console.error(e)}>
          {@render children()}
          {#snippet failed(error, reset)}
            <ErrorPanel {error} {reset} where="this page" />
          {/snippet}
        </svelte:boundary>
      </div>
      <Popups />
      <NotificationCenter />
    </div>
  </div>
</div>

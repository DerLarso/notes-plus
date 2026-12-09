import { getVersion } from "@tauri-apps/api/app";
import { convertFileSrc } from "@tauri-apps/api/core";
import { emit, emitTo } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { getCurrentWindow, PhysicalPosition } from "@tauri-apps/api/window";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";
import { commands, events } from "#lib/tauri/bindings.ts";
import { isMobileTauri, tauriCapabilities } from "./mobile";
import type { PlatformBackend, PlatformUpdate } from "./types";

// Injected by vite (`define` in vite.config.ts); absent under vitest.
declare const __TAURI_PLATFORM__: string | undefined;

const mobile = isMobileTauri(
  typeof __TAURI_PLATFORM__ === "string" ? __TAURI_PLATFORM__ : "",
  typeof navigator !== "undefined" ? navigator.userAgent : "",
  typeof navigator !== "undefined" ? navigator.platform : "",
  typeof navigator !== "undefined" ? navigator.maxTouchPoints : 0,
);

const noop = () => Promise.resolve();
const noopUnlisten = () => Promise.resolve(() => {});

let assetBase: string | undefined;
let pluginBase: string | undefined;

const assetSchemeBase = () => (assetBase ??= convertFileSrc("", "rnasset"));
const pluginSchemeBase = () => (pluginBase ??= convertFileSrc("", "rnplugin"));

export const platform = {
  capabilities: tauriCapabilities(mobile),

  commands,

  events: {
    // Window-scoped: a plain `listen` also hears events Rust sends to other windows (`emit_to`).
    open: (cb) => events.open(getCurrentWebviewWindow()).listen((e) => cb(e.payload)),
    droppedFiles: (cb) => events.droppedFiles(getCurrentWebviewWindow()).listen((e) => cb(e.payload)),
    dragDropFileEvent: (cb) => events.dragDropFileEvent(getCurrentWebviewWindow()).listen((e) => cb(e.payload)),
    settingsUpdate: (cb) => events.settingsUpdate(getCurrentWebviewWindow()).listen((e) => cb(e.payload)),
    dialogEvent: (cb) => events.dialogEvent(getCurrentWebviewWindow()).listen((e) => cb(e.payload)),
    pluginsChanged: (cb) => events.pluginsChanged(getCurrentWebviewWindow()).listen(() => cb()),
    presentEnded: (cb) => events.presentEnded(getCurrentWebviewWindow()).listen(() => cb()),
  },

  channel: {
    label: () => getCurrentWebviewWindow().label,
    listen: <T>(event: string, cb: (payload: T) => void) =>
      getCurrentWebviewWindow().listen<T>(event, (e) => cb(e.payload)),
    emit: <T>(event: string, payload?: T) => emit(event, payload),
    emitTo: <T>(target: string, event: string, payload?: T) => emitTo(target, event, payload),
  },

  window: mobile
    ? {
        isMaximized: () => Promise.resolve(false),
        onResized: noopUnlisten,
        minimize: noop,
        toggleMaximize: noop,
        close: noop,
        setDecorations: noop,
        onCloseRequested: noopUnlisten,
        outerPosition: () => Promise.resolve({ x: 0, y: 0 }),
        scaleFactor: () => Promise.resolve(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1),
        setPosition: noop,
      }
    : {
        isMaximized: () => getCurrentWindow().isMaximized(),
        onResized: (cb) => getCurrentWindow().onResized(() => cb()),
        minimize: () => getCurrentWindow().minimize(),
        toggleMaximize: () => getCurrentWindow().toggleMaximize(),
        close: () => getCurrentWindow().close(),
        setDecorations: (decorations) => getCurrentWindow().setDecorations(decorations),
        onCloseRequested: (cb) =>
          getCurrentWindow().onCloseRequested((e) => cb(() => e.preventDefault())),
        outerPosition: () => getCurrentWindow().outerPosition(),
        scaleFactor: () => getCurrentWindow().scaleFactor(),
        setPosition: (x, y) => getCurrentWindow().setPosition(new PhysicalPosition(x, y)),
      },

  assets: {
    assetUrl: (session, id) => `${assetSchemeBase()}${session}/${id}`,
    pluginUrl: (id, entry) => `${pluginSchemeBase()}${id}/${entry}`,
  },

  shell: {
    openUrl: (url) => openUrl(url),
    revealItemInDir: mobile ? noop : (path) => revealItemInDir(path),
    appVersion: () => getVersion(),
  },

  updater: mobile
    ? {
        check: () => Promise.resolve(null),
        relaunch: noop,
      }
    : {
        async check(): Promise<PlatformUpdate | null> {
          const update = await check();
          if (!update) return null;
          return {
            version: update.version,
            body: update.body,
            download: (onEvent) => update.download(onEvent),
            install: () => update.install(),
          };
        },
        relaunch: () => relaunch(),
      },
} satisfies PlatformBackend;

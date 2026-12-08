// `#lib/platform/impl.ts` is aliased to `web.ts` in `vite.config.ts` when `TARGET=web`.
import { platform } from "#lib/platform/impl.ts";

export { platform };
export const { capabilities, commands, events, channel, assets, shell, updater } = platform;
export const platformWindow = platform.window;
export type {
  PlatformAssets,
  PlatformBackend,
  PlatformCapabilities,
  PlatformChannel,
  PlatformCommands,
  PlatformEvents,
  PlatformShell,
  PlatformUpdate,
  PlatformUpdater,
  PlatformWindow,
  Unlisten,
  UpdateDownloadEvent,
} from "./types";

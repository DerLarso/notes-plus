import type { PlatformCapabilities } from "./types";

/**
 * Whether the Tauri frontend is running on a mobile OS (Android or iOS).
 * Prefers `TAURI_ENV_PLATFORM` injected at build time, falling back to
 * user-agent and iPadOS touch detection during `vite dev` without it.
 */
export function isMobileTauri(
  tauriPlatform?: string,
  userAgent?: string,
  platform?: string,
  maxTouchPoints?: number,
): boolean {
  const env = tauriPlatform?.trim().toLowerCase() ?? "";
  if (env === "android" || env === "ios") return true;
  if (env.length > 0) return false;
  if (/Android|iPhone|iPad|iPod/i.test(userAgent ?? "")) return true;
  // iPadOS 13+ sends a macOS desktop user agent with `platform === "MacIntel"` and multi-touch.
  if (platform === "MacIntel" && (maxTouchPoints ?? 0) > 1) return true;
  return false;
}

/** Capability flags for the Tauri backend, differing between desktop and mobile. */
export function tauriCapabilities(mobile: boolean): PlatformCapabilities {
  if (!mobile) {
    return {
      multiWindow: true,
      presenter: true,
      updater: true,
      plugins: true,
      nativeTitleBar: true,
      revealInFolder: true,
      penWindowDrag: true,
      collab: true,
      versionHistory: true,
      systemTrash: true,
      unloadGuard: false,
    };
  }
  return {
    multiWindow: false,
    presenter: false,
    updater: false,
    plugins: false,
    nativeTitleBar: false,
    revealInFolder: false,
    penWindowDrag: false,
    collab: false,
    versionHistory: true,
    systemTrash: false,
    unloadGuard: true,
  };
}

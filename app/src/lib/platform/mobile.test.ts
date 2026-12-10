import { describe, expect, it } from "vitest";
import { isMobileTauri, tauriCapabilities } from "./mobile";

describe("isMobileTauri", () => {
  it("detects Android and iOS from TAURI_ENV_PLATFORM", () => {
    expect(isMobileTauri("android", "Mozilla/5.0 (X11; Linux x86_64)")).toBe(true);
    expect(isMobileTauri("ios", "Mozilla/5.0 (Macintosh; Intel Mac OS X)")).toBe(true);
    expect(isMobileTauri("Android")).toBe(true);
    expect(isMobileTauri("iOS")).toBe(true);
  });

  it("treats explicit desktop TAURI_ENV_PLATFORM as non-mobile even with a mobile UA", () => {
    const androidUa = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36";
    expect(isMobileTauri("linux", androidUa)).toBe(false);
    expect(isMobileTauri("windows", androidUa)).toBe(false);
    expect(isMobileTauri("macos", androidUa)).toBe(false);
  });

  it("falls back to user-agent detection when TAURI_ENV_PLATFORM is empty", () => {
    expect(isMobileTauri("", "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36")).toBe(true);
    expect(isMobileTauri("", "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)")).toBe(true);
    expect(isMobileTauri("", "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)")).toBe(true);
    expect(isMobileTauri("", "Mozilla/5.0 (iPod touch; CPU iPhone OS 15_0 like Mac OS X)")).toBe(true);
  });

  it("detects iPadOS desktop-mode UA via MacIntel + maxTouchPoints > 1", () => {
    const macUa = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15";
    expect(isMobileTauri("", macUa, "MacIntel", 5)).toBe(true);
    expect(isMobileTauri("", macUa, "MacIntel", 0)).toBe(false);
    expect(isMobileTauri("", macUa, "MacIntel", 1)).toBe(false);
  });

  it("returns false for desktop user agents and empty inputs", () => {
    expect(isMobileTauri("", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Win32", 10)).toBe(false);
    expect(isMobileTauri("", "Mozilla/5.0 (X11; Linux x86_64)", "Linux x86_64", 10)).toBe(false);
    expect(isMobileTauri()).toBe(false);
  });
});

describe("tauriCapabilities", () => {
  it("enables all desktop capabilities when mobile is false", () => {
    expect(tauriCapabilities(false)).toEqual({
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
    });
  });

  it("disables desktop-only capabilities and enables unloadGuard when mobile is true", () => {
    expect(tauriCapabilities(true)).toEqual({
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
    });
  });
});

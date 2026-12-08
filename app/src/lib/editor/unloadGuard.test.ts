import { describe, expect, it } from "vitest";
import { flushableTabs, installUnloadGuard, needsLeaveGuard, type GuardedTab } from "./unloadGuard";

const saved: GuardedTab = { unsaved: false, unfiled: false };
const dirty: GuardedTab = { unsaved: true, unfiled: false };
const unfiled: GuardedTab = { unsaved: true, unfiled: true };

/** A window stand-in: the event target plus a document with a visibility state. */
function fakeWindow() {
  const document = Object.assign(new EventTarget(), { visibilityState: "visible" as DocumentVisibilityState });
  return Object.assign(new EventTarget(), { document });
}

describe("flushableTabs", () => {
  it("keeps unsaved tabs that have a file or library slot", () => {
    const tabs = [saved, dirty, unfiled];
    expect(flushableTabs(tabs)).toEqual([dirty]);
  });

  it("returns nothing when every tab is saved", () => {
    expect(flushableTabs([saved, saved])).toEqual([]);
  });
});

describe("needsLeaveGuard", () => {
  it("guards when any tab is unsaved, unfiled ones included", () => {
    expect(needsLeaveGuard([saved, unfiled])).toBe(true);
    expect(needsLeaveGuard([saved, dirty])).toBe(true);
  });

  it("does not guard when everything is saved", () => {
    expect(needsLeaveGuard([])).toBe(false);
    expect(needsLeaveGuard([saved])).toBe(false);
  });
});

describe("installUnloadGuard", () => {
  it("saves unsaved tabs when the page is hidden, with autosave on", () => {
    const win = fakeWindow();
    const saves: GuardedTab[] = [];
    installUnloadGuard(win, { tabs: () => [saved, dirty, unfiled], autosave: () => true, save: (t) => saves.push(t) });

    win.document.visibilityState = "hidden";
    win.document.dispatchEvent(new Event("visibilitychange"));
    expect(saves).toEqual([dirty]);
  });

  it("does nothing on a visible change", () => {
    const win = fakeWindow();
    const saves: GuardedTab[] = [];
    installUnloadGuard(win, { tabs: () => [dirty], autosave: () => true, save: (t) => saves.push(t) });

    win.document.dispatchEvent(new Event("visibilitychange"));
    expect(saves).toEqual([]);
  });

  it("flushes on pagehide too, and never without autosave", () => {
    const win = fakeWindow();
    const saves: GuardedTab[] = [];
    let autosave = false;
    installUnloadGuard(win, { tabs: () => [dirty], autosave: () => autosave, save: (t) => saves.push(t) });

    win.dispatchEvent(new Event("pagehide"));
    expect(saves).toEqual([]);

    autosave = true;
    win.dispatchEvent(new Event("pagehide"));
    expect(saves).toEqual([dirty]);
  });

  it("prompts before leaving only while a tab is unsaved", () => {
    const win = fakeWindow();
    let tabs: GuardedTab[] = [saved];
    installUnloadGuard(win, { tabs: () => tabs, autosave: () => true, save: () => {} });

    const clean = new Event("beforeunload", { cancelable: true });
    win.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);

    // Node's Event treats `returnValue = ""` as a cancel, so shadow it with a
    // plain property to see the prompt come from preventDefault and the value.
    tabs = [saved, unfiled];
    const dirtyEvent = new Event("beforeunload", { cancelable: true });
    Object.defineProperty(dirtyEvent, "returnValue", { value: undefined, writable: true });
    win.dispatchEvent(dirtyEvent);
    expect(dirtyEvent.defaultPrevented).toBe(true);
    expect(dirtyEvent.returnValue).toBe("");
  });

  it("removes every listener when disposed", () => {
    const win = fakeWindow();
    const saves: GuardedTab[] = [];
    const dispose = installUnloadGuard(win, { tabs: () => [dirty], autosave: () => true, save: (t) => saves.push(t) });
    dispose();

    win.dispatchEvent(new Event("pagehide"));
    win.document.dispatchEvent(new Event("visibilitychange"));
    const e = new Event("beforeunload", { cancelable: true });
    win.dispatchEvent(e);
    expect(saves).toEqual([]);
    expect(e.defaultPrevented).toBe(false);
  });
});

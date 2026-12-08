import { describe, expect, test } from "vitest";
import { installPageZoomGuard, nudgedViewport } from "./pageZoomGuard";

/** Dispatches a cancelable event and reports whether it was cancelled. */
function fire(target: EventTarget, type: string, init: { ctrlKey?: boolean } = {}): boolean {
  const e = new Event(type, { cancelable: true });
  if (init.ctrlKey !== undefined) Object.defineProperty(e, "ctrlKey", { value: init.ctrlKey });
  target.dispatchEvent(e);
  return e.defaultPrevented;
}

describe("installPageZoomGuard", () => {
  test("cancels Safari pinch gestures", () => {
    const target = new EventTarget();
    installPageZoomGuard(target);
    expect(fire(target, "gesturestart")).toBe(true);
    expect(fire(target, "gesturechange")).toBe(true);
    expect(fire(target, "gestureend")).toBe(true);
  });

  test("cancels ctrl+wheel (trackpad pinch) but not a plain wheel", () => {
    const target = new EventTarget();
    installPageZoomGuard(target);
    expect(fire(target, "wheel", { ctrlKey: true })).toBe(true);
    expect(fire(target, "wheel", { ctrlKey: false })).toBe(false);
  });

  test("stops cancelling once removed", () => {
    const target = new EventTarget();
    const stop = installPageZoomGuard(target);
    stop();
    expect(fire(target, "gesturestart")).toBe(false);
    expect(fire(target, "wheel", { ctrlKey: true })).toBe(false);
  });

  test("adds nothing when app.html's first-paint guard is already there", () => {
    const target = Object.assign(new EventTarget(), { __pageZoomGuard: true });
    const stop = installPageZoomGuard(target);
    expect(fire(target, "gesturestart")).toBe(false);
    expect(fire(target, "wheel", { ctrlKey: true })).toBe(false);
    expect(() => stop()).not.toThrow();
  });
});

describe("nudgedViewport", () => {
  test("sets maximum-scale just above 1 and keeps the rest of the meta", () => {
    const meta = "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no";
    expect(nudgedViewport(meta)).toBe(
      "width=device-width, initial-scale=1, maximum-scale=1.0001, user-scalable=no",
    );
  });

  test("leaves a meta without maximum-scale unchanged", () => {
    const meta = "width=device-width, initial-scale=1";
    expect(nudgedViewport(meta)).toBe(meta);
  });
});

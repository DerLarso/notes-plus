/*
 * Stops the browser zooming the whole page. `touch-action` (app.css) and the
 * viewport meta (app.html) already rule out pinch and double-tap zoom where
 * they apply; this covers what they cannot: Safari's pinch events (iPadOS,
 * and WebKit wherever it sends them) and ctrl+wheel, which is how desktop
 * trackpads pinch. Note zoom is not affected: `canvasController` zooms the
 * note in its own code and cancels wheel events itself.
 *
 * app.html's inline script installs the same listeners before any bundle
 * loads, so the splash is covered too. It sets `window.__pageZoomGuard`, and
 * then this function adds nothing; it only installs its own when that copy is
 * missing.
 */

/** Safari's non-standard pinch events. Cancelling them stops page zoom. */
const GESTURE_EVENTS = ["gesturestart", "gesturechange", "gestureend"] as const;

/**
 * Cancels page-zoom gestures on `target` until the returned function runs.
 * Listeners are in the capture phase and non-passive, so no element that
 * stops propagation can let one through, and `preventDefault` takes effect.
 */
export function installPageZoomGuard(target: EventTarget = window): () => void {
  if ((target as { __pageZoomGuard?: boolean }).__pageZoomGuard) return () => {};

  const options: AddEventListenerOptions = { capture: true, passive: false };
  const cancel = (e: Event) => e.preventDefault();
  const cancelCtrlWheel = (e: Event) => {
    if ((e as WheelEvent).ctrlKey) e.preventDefault();
  };

  for (const type of GESTURE_EVENTS) target.addEventListener(type, cancel, options);
  target.addEventListener("wheel", cancelCtrlWheel, options);

  return () => {
    for (const type of GESTURE_EVENTS) target.removeEventListener(type, cancel, options);
    target.removeEventListener("wheel", cancelCtrlWheel, options);
  };
}

/**
 * The viewport meta content with `maximum-scale` set just above 1. WebKit
 * re-reads the viewport when the meta changes, so a zoom already applied
 * can be undone by changing it and changing it back (a known WebKit trick).
 */
export function nudgedViewport(content: string): string {
  return content.replace(/maximum-scale=[^,\s]*/, "maximum-scale=1.0001");
}

/**
 * Resets a page zoom that is already on screen, for example one made on the
 * splash before the guard ran. Does nothing unless the visual viewport is
 * zoomed. Best effort: untested on real iOS, and it never throws.
 */
export function resetPageZoom(): void {
  try {
    const vv = window.visualViewport;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (!vv || vv.scale <= 1.01 || !meta) return;
    const content = meta.content;
    meta.content = nudgedViewport(content);
    requestAnimationFrame(() => {
      meta.content = content;
    });
  } catch {
    // The reset is a courtesy; the guard above still stops new zooms.
  }
}

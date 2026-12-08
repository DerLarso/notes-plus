/*
 * Build-time target seam.
 *
 * Default builds resolve this file (`tauri.ts`). Web builds (`TARGET=web`)
 * alias `#lib/platform/impl.ts` to `web.ts` in `vite.config.ts`, so `@tauri-apps/*`
 * is never bundled into the web output and web code is never bundled into Tauri.
 */
export { platform } from "./tauri";

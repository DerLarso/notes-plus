import { assets as platformAssets } from "#lib/platform/index.ts";
import { assetRevision } from "#lib/editor/assetRevisions.svelte.ts";

/*
 * Note attachments (images, PDF page renders) never live in the frontend as
 * data: the backend serves each one at a URL, read on demand from the note's
 * file or its cache (see `assets.rs`). Blocks and pages hold only an id;
 * an `Assets` function turns an id into that URL for one note's session.
 */

/** Asset id -> URL the webview can load it from (`undefined`: not available). */
export type Assets = (id: string) => string | undefined;

/** The attachments of the tab whose session is `session` (`Tab.assets`). */
export function sessionAssets(session: string): (id: string) => string {
  return (id) => withRevision(platformAssets.assetUrl(session, id), assetRevision(id));
}

/**
 * Adds `?r=<rev>` to a backend attachment URL once it has been bumped, so a
 * copy that arrived late is a new URL. The backend ignores the query. Web
 * attachments are `blob:` URLs, which take no query, so they stay as they are.
 */
export function withRevision(url: string, rev: number): string {
  if (rev === 0 || !isBackendUrl(url)) return url;
  return `${url}?r=${rev}`;
}

function isBackendUrl(url: string): boolean {
  return (
    url.startsWith("rnasset:") ||
    url.startsWith("http://rnasset.localhost/") ||
    url.startsWith("https://rnasset.localhost/")
  );
}

/**
 * An attachment as a data URL, for output that must stand alone (an SVG
 * export): an `rnasset:` URL means nothing outside the app.
 */
export async function assetDataUrl(url: string): Promise<string | undefined> {
  if (!url) return undefined;
  try {
    const blob = await (await fetch(url)).blob();
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  } catch {
    return undefined;
  }
}

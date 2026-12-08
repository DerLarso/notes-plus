import type { RoomRole } from "#lib/tauri/bindings.ts";

/**
 * The per-peer roles a joiner starts with: each peer the room's policy admits
 * as a viewer. A peer that is not listed is an editor, which is the default
 * `peerEffectiveRole` gives.
 */
export function viewerRoles(viewerPeers: readonly string[]): Record<string, RoomRole> {
  const roles: Record<string, RoomRole> = {};
  for (const peerId of viewerPeers) roles[peerId] = "viewer";
  return roles;
}

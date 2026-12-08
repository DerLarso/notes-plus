import type { PageRailMode, ToolbarDock } from "#lib/tauri/bindings.ts";

export type RailSide = "left" | "right";

/**
 * The edge the page rail sits on, or `undefined` when it is hidden. "left_hand"
 * puts it on the right edge and "right_hand" on the left, the edge the writing
 * hand does not rest on. A toolbar docked on that edge pushes the rail to the
 * other one. Off, a missing mode (an unknown value from a newer file) and a
 * single page all hide it.
 */
export function pageRailSide(
  mode: PageRailMode | undefined,
  dock: ToolbarDock,
  pageCount: number,
): RailSide | undefined {
  if (pageCount <= 1) return undefined;
  const edge: RailSide | undefined = mode === "left_hand" ? "right" : mode === "right_hand" ? "left" : undefined;
  if (edge === undefined) return undefined;
  if (dock !== edge) return edge;
  return edge === "left" ? "right" : "left";
}

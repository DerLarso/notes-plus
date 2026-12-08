import { describe, expect, it } from "vitest";
import { viewerRoles } from "./viewerRoles.ts";

describe("viewerRoles", () => {
  it("marks each admitted viewer and leaves every other peer to the editor default", () => {
    const roles = viewerRoles(["ann", "bob"]);
    expect(roles).toEqual({ ann: "viewer", bob: "viewer" });
    expect(roles["cy"]).toBeUndefined();
  });

  it("gives no roles when the room has no viewers", () => {
    expect(viewerRoles([])).toEqual({});
  });
});

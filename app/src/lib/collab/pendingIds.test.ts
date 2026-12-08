import { describe, expect, it } from "vitest";
import { PendingIds } from "./pendingIds";

describe("PendingIds", () => {
  it("keeps an id pending while another send still holds it", () => {
    const pending = new PendingIds();
    const first = pending.hold(["a", "b"]);
    const second = pending.hold(["b"]);

    first();
    expect([...pending.ids]).toEqual(["b"]);
    second();
    expect([...pending.ids]).toEqual([]);
  });

  it("releases its ids once, even when called again", () => {
    const pending = new PendingIds();
    const first = pending.hold(["a", "b"]);
    pending.hold(["b"]);

    first();
    first();
    expect([...pending.ids]).toEqual(["b"]);
  });
});

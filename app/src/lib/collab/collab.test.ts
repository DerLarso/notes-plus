import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { qrCodeSvg, qrCodeSvgForBytes } from "./qr";

describe("qrCodeSvg", () => {
  it("renders a valid SVG for a room ticket and returns null for empty text", () => {
    expect(qrCodeSvg("")).toBeNull();
    const svg = qrCodeSvg("rnp-room:eyJ0b3BpYyI6ImFiYyIsInBlZXJzIjpbInAxIl0sInJvbGUiOiJlZGl0b3IifQ");
    expect(svg).toContain("<svg ");
    expect(svg).toContain("viewBox=");
    expect(svg).toContain("<path ");
  });

  it("leaves the four-module quiet zone ISO 18004 asks for", () => {
    // The top-left module of every code is dark, and it is the first cell
    // drawn: it sits right after the quiet zone, at 4,4.
    expect(qrCodeSvg("rnp-room:abc")).toContain('<path d="M4,4h1v1h-1z');
  });

  it("encodes non-ASCII text as UTF-8 bytes, not one byte per character", () => {
    // "é" is C3 A9 in UTF-8. Keeping only its low byte would give E9 instead.
    expect(qrCodeSvg("é")).toBe(qrCodeSvgForBytes(new Uint8Array([0xc3, 0xa9])));
    expect(qrCodeSvg("é")).not.toBe(qrCodeSvgForBytes(new Uint8Array([0xe9])));
  });
});

const collabWasmPath = resolve(import.meta.dirname, "wasm/collab_wasm_bg.wasm");
const hasCollabWasm = existsSync(collabWasmPath);

describe.skipIf(!hasCollabWasm)("collab-wasm (real WASM)", () => {
  it("encodes/decodes tickets and enforces view-only role on WasmCollabDoc", async () => {
    const mod = await import("#lib/collab/wasm/collab_wasm.js");
    mod.initSync({ module: readFileSync(collabWasmPath) });

    const ticket = mod.encode_room_ticket(
      JSON.stringify({
        room: "a".repeat(64),
        host: "b".repeat(64),
        invite: "c".repeat(64),
        relay_url: "https://relay.school.edu",
        role: "viewer",
        title: "Biology",
      }),
    );
    expect(ticket.startsWith("rnp-room:")).toBe(true);
    const decoded = JSON.parse(mod.decode_room_ticket(ticket));
    expect(decoded.role).toBe("viewer");
    expect(decoded.relay_url).toBe("https://relay.school.edu");
    expect(decoded.invite).toBe("c".repeat(64));

    // The previous prefix (`rnp-room2:`) is refused as an invalid ticket.
    let refused = "";
    try {
      mod.decode_room_ticket("rnp-room2:abc");
    } catch (e) {
      refused = String(e);
    }
    expect(refused).toMatch(/Invalid collaboration ticket/);

    const viewerDoc = new mod.WasmCollabDoc("viewer");
    expect(() =>
      viewerDoc.apply_local_change(JSON.stringify({ pageId: "p1", layers: [] })),
    ).toThrow(/Read-only/);
    viewerDoc.free();
  });
});

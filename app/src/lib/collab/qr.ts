import qrcode from "qrcode-generator";

/** ISO/IEC 18004 asks for this many empty modules around the code. */
const QUIET_ZONE = 4;

/**
 * Renders `text` as a crisp, self-contained inline SVG QR code (works 100%
 * offline in both Tauri and PWA). Returns `null` if `text` is empty or exceeds
 * QR capacity.
 */
export function qrCodeSvg(text: string): string | null {
  if (!text) return null;
  return qrCodeSvgForBytes(new TextEncoder().encode(text));
}

/** The code for the bytes of a text (`qrCodeSvg` encodes it as UTF-8 first). */
export function qrCodeSvgForBytes(bytes: Uint8Array): string | null {
  try {
    // Byte mode reads one character per byte, keeping its low 8 bits. The
    // bytes go in as characters 0-255, so non-ASCII text is not truncated.
    const data = Array.from(bytes, (b) => String.fromCharCode(b)).join("");
    // Type number 0 auto-selects the smallest version that fits `data`.
    const qr = qrcode(0, "L");
    qr.addData(data, "Byte");
    qr.make();
    const count = qr.getModuleCount();
    const size = count + QUIET_ZONE * 2;
    const cells: string[] = [];
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) {
          cells.push(`M${c + QUIET_ZONE},${r + QUIET_ZONE}h1v1h-1z`);
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#ffffff"/><path d="${cells.join("")}" fill="#11111b"/></svg>`;
  } catch {
    return null;
  }
}

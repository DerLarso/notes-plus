import { describe, expect, it } from "bun:test";
import type { ImportedBlock } from "../../../app/src/lib/plugins/importTypes.ts";
import { appFont, convert, SCALE } from "./convert.ts";
import { rtfText, type GnNotebook, type GnTextBox } from "./goodnotes.ts";
import { parseRtf } from "./rtf.ts";

// A text box as GoodNotes writes it (Apple's text system): a bold word, a centred paragraph.
const BOX = String.raw`{\rtf1\ansi\ansicpg1252\cocoartf2822
{\fonttbl\f0\fswiss\fcharset0 HelveticaNeue;\f1\fserif Georgia;}
{\colortbl;\red255\green255\blue255;\red200\green10\blue0;}
\pard\tx560\qc
\f0\fs44 \cf2 Plicht \b 2\b0 \f1 end}`;

function notebook(box: GnTextBox): GnNotebook {
  return {
    title: "t",
    pages: [{ id: "p", width: 1000, height: 1000, paperPage: 1, elements: [box] }],
    attachments: new Map(),
    warnings: [],
  };
}

const boxOf = (rtf: string): GnTextBox => ({ type: "textbox", x: 10, y: 20, width: 300, text: rtfText(parseRtf(rtf)) });

function textOf(rtf: string): Extract<ImportedBlock, { type: "Text" }> {
  const note = convert(notebook(boxOf(rtf)), () => undefined);
  const block = note.pages[0].blocks[0];
  if (block?.type !== "Text") throw new Error("expected a text block");
  return block;
}

describe("convert: text boxes", () => {
  it("carries the font, alignment and runs of an older text box", () => {
    const b = textOf(BOX);
    expect(b).toMatchObject({
      text: "Plicht 2end",
      font_size: 22 * SCALE,
      color: "#c80a00",
      font_family: "sans",
      align: "center",
    });
    // Each span names its own font and bold; the builder drops what repeats the block's.
    expect(b.runs?.map((r) => [r.text, r.bold ?? false, r.font_family])).toEqual([
      ["Plicht ", false, "sans"],
      ["2", true, "sans"],
      ["end", false, "serif"],
    ]);
    expect(b.runs?.map((r) => r.text).join("")).toBe(b.text);
  });

  it("leaves out alignment and font that a plain text box does not have", () => {
    // The runs are still listed; the app drops them, having no style to keep.
    const b = textOf(String.raw`{\rtf1\f0\fs24 Hallo}`);
    expect(b).not.toHaveProperty("align");
    expect(b).not.toHaveProperty("font_family");
    expect(b.runs?.some((r) => r.bold || r.italic || r.underline || r.strikethrough || r.font_family)).toBe(false);
  });

  it("keeps the font size of the runs in content units", () => {
    const b = textOf(String.raw`{\rtf1\fs24 Klein {\fs48 gross}}`);
    expect(b.font_size).toBe(12 * SCALE);
    expect(b.runs?.find((r) => r.text === "gross")?.font_size).toBe(24 * SCALE);
  });
});

describe("appFont", () => {
  it("maps GoodNotes font names to the app's presets by their words", () => {
    expect(appFont("HelveticaNeue")).toBe("sans");
    expect(appFont("Arial Rounded MT Bold")).toBe("sans");
    expect(appFont("Georgia")).toBe("serif");
    expect(appFont("Times New Roman")).toBe("serif");
    expect(appFont("Courier New")).toBe("mono");
    expect(appFont("Segoe Print")).toBe("handwriting");
    // "Comic Sans" contains "sans", but it is a handwriting face.
    expect(appFont("Comic Sans MS")).toBe("handwriting");
  });

  it("passes a name with no preset on unchanged, and nothing for none", () => {
    expect(appFont("Wingdings")).toBe("Wingdings");
    expect(appFont(undefined)).toBeUndefined();
    expect(appFont("")).toBeUndefined();
  });
});

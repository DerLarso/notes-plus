import { describe, expect, it } from "vitest";
import { classifyDroppedFile } from "./webDrop";

describe("classifyDroppedFile", () => {
  it("opens .rnpf notes, whatever their case", () => {
    expect(classifyDroppedFile("Lecture 3.rnpf", "")).toEqual({ kind: "notebook", mime: "" });
    expect(classifyDroppedFile("OLD.RNPF", "application/zip")).toEqual({ kind: "notebook", mime: "" });
  });

  it("takes images and PDFs by extension, with the type desktop would give", () => {
    expect(classifyDroppedFile("scan.PDF", "")).toEqual({ kind: "attachment", mime: "application/pdf" });
    expect(classifyDroppedFile("photo.jpeg", "")).toEqual({ kind: "attachment", mime: "image/jpeg" });
    expect(classifyDroppedFile("diagram.svg", "")).toEqual({ kind: "attachment", mime: "image/svg+xml" });
    expect(classifyDroppedFile("a.b.webp", "")).toEqual({ kind: "attachment", mime: "image/webp" });
  });

  it("falls back to the browser's type when the name has no usable extension", () => {
    expect(classifyDroppedFile("clipboard", "image/png")).toEqual({ kind: "attachment", mime: "image/png" });
    expect(classifyDroppedFile("scan", "Application/PDF")).toEqual({
      kind: "attachment",
      mime: "application/pdf",
    });
    expect(classifyDroppedFile(".png", "image/png")).toEqual({ kind: "attachment", mime: "image/png" });
  });

  it("leaves everything else to the importers, which the web has none of", () => {
    expect(classifyDroppedFile("Notes.goodnotes", "")).toEqual({ kind: "other", mime: "" });
    expect(classifyDroppedFile("page.html", "text/html")).toEqual({ kind: "other", mime: "" });
    expect(classifyDroppedFile("README", "")).toEqual({ kind: "other", mime: "" });
    expect(classifyDroppedFile(".rnpf.zip", "")).toEqual({ kind: "other", mime: "" });
  });

  it("does not read prototype keys as extensions", () => {
    expect(classifyDroppedFile("x.constructor", "")).toEqual({ kind: "other", mime: "" });
    expect(classifyDroppedFile("x.__proto__", "")).toEqual({ kind: "other", mime: "" });
  });
});

import { describe, expect, it } from "vitest";
import { exportedFilesMessage } from "./exportMessage";

describe("exportedFilesMessage", () => {
  it("names the folder of a desktop export", () => {
    expect(exportedFilesMessage(3, "C:\\Users\\me\\Exports\\Lecture 3 - 1.png")).toBe(
      "Exported 3 files to C:\\Users\\me\\Exports",
    );
    expect(exportedFilesMessage(2, "/home/me/exports/a.png")).toBe("Exported 2 files to /home/me/exports");
  });

  it("does not invent a folder for a bare file name, as a web download gives", () => {
    expect(exportedFilesMessage(3, "Lecture 3 - 1.png")).toBe("Exported 3 files");
  });
});

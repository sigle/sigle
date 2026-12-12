import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createZip, openZip } from "./zip";

describe("zip", () => {
  it("creates and reads back deflated and stored entries including UTF-8 names", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sigle-zip-test-"));
    const zipPath = path.join(tmpDir, "backup.zip");

    try {
      const longText = "Hello Sigle archive! ".repeat(200);
      const tinyBinary = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ]);
      const zipBytes = createZip([
        { name: "README.txt", data: Buffer.from(longText, "utf8") },
        {
          name: "posts/2022-04-04-café.md",
          data: Buffer.from("# Café\n", "utf8"),
        },
        { name: "images/sample.png", data: tinyBinary },
      ]);

      fs.writeFileSync(zipPath, zipBytes);

      const archive = openZip(zipPath);
      expect(archive).not.toBeNull();

      try {
        expect(archive?.entries.size).toBe(3);
        expect(archive?.readEntry("README.txt")?.toString("utf8")).toBe(
          longText,
        );
        expect(
          archive?.readEntry("posts/2022-04-04-café.md")?.toString("utf8"),
        ).toBe("# Café\n");
        expect(archive?.readEntry("images/sample.png")).toEqual(tinyBinary);
        expect(archive?.readEntry("missing.txt")).toBeNull();
      } finally {
        archive?.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

// @vitest-environment node
import { describe, expect, it } from "vite-plus/test";
import Image from "./opengraph-image";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47];

describe("site open graph image", () => {
  it("renders a valid PNG", async () => {
    const response = Image();
    const body = new Uint8Array(await response.arrayBuffer());

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(PNG_SIGNATURE.every((byte, index) => body[index] === byte)).toBe(
      true,
    );
  });
});

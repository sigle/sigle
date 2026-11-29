// @vitest-environment node
import { POST_METADATA_LIMITS } from "@sigle/sdk";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

// A 1x1 PNG, for the author's avatar.
const AVATAR_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47];

const postWithTitle = (title: string) => ({
  id: "post-1",
  title,
  createdAt: "2026-11-01T00:00:00.000Z",
  author: {
    address: "SP3FBR2AGK5H9QBDH3EEN6DF8EK8JY7RX8QJ5SVTE",
    profile: null,
  },
});

const realFetch = globalThis.fetch;

// openapi-fetch captures `fetch` when the client is created, so stub it
// before importing the route module graph afresh. The avatar is fetched
// through it too, and the renderer loads its WebAssembly from a data URL.
const renderImage = async (post: unknown) => {
  vi.stubGlobal("fetch", async (input: Request | string | URL) => {
    const url = new URL(
      typeof input === "string"
        ? input
        : "href" in input
          ? input.href
          : input.url,
    );

    if (url.hostname === "api.dicebear.com") {
      return new Response(AVATAR_PNG, {
        headers: { "content-type": "image/png" },
      });
    }

    if (url.pathname === "/api/posts/post-1") {
      return post === undefined
        ? Response.json({ message: "Post not found" }, { status: 404 })
        : Response.json(post);
    }

    return realFetch(input);
  });
  vi.resetModules();
  const { default: Image } = await import("./opengraph-image");

  const startedAt = performance.now();
  const response = await Image({
    params: Promise.resolve({ postId: "post-1" }),
  });
  const body = new Uint8Array(await response.arrayBuffer());

  return {
    status: response.status,
    contentType: response.headers.get("content-type"),
    isPng: PNG_SIGNATURE.every((byte, index) => body[index] === byte),
    renderMillis: performance.now() - startedAt,
  };
};

describe("post open graph image", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns 404 when the API does not return the post, hidden posts included", async () => {
    const image = await renderImage(undefined);

    expect(image.status).toBe(404);
  });

  it("renders the longest title a post can have without stalling the server", async () => {
    // Loads the renderer, so the timed render below measures the layout only.
    await renderImage(postWithTitle("A short title"));

    // One unbroken word is the slowest title to lay out: 50,000 characters
    // stalled the event loop for 4 seconds. The longest title takes
    // milliseconds, the bound only catches a layout that no longer scales.
    const image = await renderImage(
      postWithTitle("W".repeat(POST_METADATA_LIMITS.title)),
    );

    expect(image).toStrictEqual({
      status: 200,
      contentType: "image/png",
      isPng: true,
      renderMillis: expect.toSatisfy((millis: number) => millis < 1000),
    });
  });
});

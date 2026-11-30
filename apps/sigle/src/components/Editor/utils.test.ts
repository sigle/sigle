import { PostMetadataSchema, serializeMetadataForSigning } from "@sigle/sdk";
import { describe, expect, it } from "vite-plus/test";
import { generateSigleMetadataFromForm } from "./utils";

const post = {
  type: "draft" as const,
  title: "My title",
  content: "Hello **world**",
  metaTitle: "Meta title",
  metaDescription: "Meta description",
  canonicalUri: "https://example.com/original",
  coverImage: "https://cdn.example/cover.webp",
  tags: ["web3"],
  contentWarning: "nsfw" as const,
};

const build = (overrides: Partial<typeof post> = {}) =>
  generateSigleMetadataFromForm({
    postId: "draft-1",
    author: "ST2PT21HM9BNTN8JNQ5CV5YKDGXDSMPPS8J9VSX0W",
    post: { ...post, ...overrides },
  });

describe(generateSigleMetadataFromForm, () => {
  it("builds metadata the SDK schema accepts", () => {
    const result = build();

    expect(() => PostMetadataSchema.parse(result)).not.toThrow();
    expect(result.content.id).toBe("draft-1");
    expect(result.content.author).toBe(
      "ST2PT21HM9BNTN8JNQ5CV5YKDGXDSMPPS8J9VSX0W",
    );
    expect(result.content.coverImage).toStrictEqual({
      url: "https://cdn.example/cover.webp",
    });
  });

  it("writes the meta fields as fields of the content", () => {
    const result = build();

    expect(result.content).toMatchObject({
      metaTitle: "Meta title",
      metaDescription: "Meta description",
      canonicalUri: "https://example.com/original",
    });
  });

  it("serializes identically before and after server schema parsing", () => {
    const result = build();
    const { signature: _, ...unsigned } = result;

    // Both the client and server sign/verify the RFC 8785 (JCS) canonical JSON,
    // so the message survives a JSON round trip and zod parse unchanged.
    expect(
      serializeMetadataForSigning(
        // oxlint-disable-next-line unicorn/prefer-structured-clone -- tests the JSON round trip
        PostMetadataSchema.parse(JSON.parse(JSON.stringify(unsigned))),
      ),
    ).toBe(serializeMetadataForSigning(unsigned));
  });

  it("leaves empty meta fields, coverImage, and tags out", () => {
    const result = build({
      metaTitle: undefined,
      metaDescription: undefined,
      canonicalUri: undefined,
      coverImage: undefined,
      tags: [],
    });

    // zod keeps the keys with `undefined` values; the signed JSON drops them.
    // oxlint-disable-next-line unicorn/prefer-structured-clone -- tests the JSON round trip
    const signedContent = JSON.parse(JSON.stringify(result.content));

    expect(Object.keys(signedContent)).toStrictEqual([
      "id",
      "author",
      "title",
      "body",
      "contentWarning",
    ]);
  });
});

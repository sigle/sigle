import { describe, expect, it } from "vite-plus/test";
import type { MetadataAttribute } from "./metadata-attribute.js";
import type { PostMetadata } from "./post.js";
import { PostMetadataSchemaId } from "./config.js";
import { MediaImageMimeType } from "./media.js";
import { MetadataAttributeType } from "./metadata-attribute.js";
import { PostMetadataSchema } from "./post.js";

const createMetadata = (
  overrides: Partial<PostMetadata> = {},
  contentOverrides: Partial<PostMetadata["content"]> = {},
): PostMetadata => ({
  $schema: PostMetadataSchemaId.LATEST,
  ...overrides,
  content: {
    id: "post-id",
    title: "A title",
    content: "Some **Markdown**.",
    excerpt: "Some Markdown.",
    ...contentOverrides,
  },
});

const stringAttribute = (key: string, value: string): MetadataAttribute => ({
  type: MetadataAttributeType.STRING,
  key,
  value,
});

/** The paths of the issues the schema reports, empty when it accepts. */
const issuePaths = (metadata: unknown): Array<string> =>
  PostMetadataSchema.safeParse(metadata).error?.issues.map((issue) =>
    issue.path.join("."),
  ) ?? [];

describe("PostMetadataSchema limits", () => {
  it("accepts metadata at the limits", () => {
    expect(
      issuePaths(
        createMetadata(
          {},
          {
            title: "a".repeat(300),
            excerpt: "a".repeat(1000),
            metaTitle: "a".repeat(100),
            metaDescription: "a".repeat(250),
            canonicalUri: `https://example.com/${"a".repeat(180)}`,
            attributes: [stringAttribute("a".repeat(100), "a".repeat(1000))],
            coverImage: {
              url: "ar://cover-transaction-id",
              type: MediaImageMimeType.PNG,
              alt: "a".repeat(1000),
            },
          },
        ),
      ),
    ).toStrictEqual([]);
  });

  it.each([
    {
      name: "a title over 300 characters",
      metadata: createMetadata({}, { title: "a".repeat(301) }),
      path: "content.title",
    },
    {
      name: "an excerpt over 1000 characters",
      metadata: createMetadata({}, { excerpt: "a".repeat(1001) }),
      path: "content.excerpt",
    },
    {
      name: "an attribute value over 1000 characters",
      metadata: createMetadata(
        {},
        { attributes: [stringAttribute("other", "a".repeat(1001))] },
      ),
      path: "content.attributes.0.value",
    },
    {
      name: "a meta title over 100 characters",
      metadata: createMetadata({}, { metaTitle: "a".repeat(101) }),
      path: "content.metaTitle",
    },
    {
      name: "a meta description over 250 characters",
      metadata: createMetadata({}, { metaDescription: "a".repeat(251) }),
      path: "content.metaDescription",
    },
    {
      name: "a canonical URI that is not http(s)",
      metadata: createMetadata({}, { canonicalUri: "javascript:alert(1)" }),
      path: "content.canonicalUri",
    },
    {
      name: "a cover image alt over 1000 characters",
      metadata: createMetadata(
        {},
        {
          coverImage: {
            url: "ar://cover",
            type: MediaImageMimeType.PNG,
            alt: "a".repeat(1001),
          },
        },
      ),
      path: "content.coverImage.alt",
    },
    {
      name: "an attribute key over 100 characters",
      metadata: createMetadata(
        {},
        { attributes: [stringAttribute("a".repeat(101), "value")] },
      ),
      path: "content.attributes.0.key",
    },
    {
      name: "a cover image URL with another scheme",
      metadata: createMetadata(
        {},
        {
          coverImage: {
            url: "data:image/png;base64,AAAA",
            type: MediaImageMimeType.PNG,
          },
        },
      ),
      path: "content.coverImage.url",
    },
    {
      name: "a Date attribute value over 1000 characters",
      metadata: createMetadata(
        {},
        {
          attributes: [
            {
              type: MetadataAttributeType.DATE,
              key: "date",
              value: `2026-01-01T00:00:00.${"1".repeat(1000)}Z`,
            },
          ],
        },
      ),
      path: "content.attributes.0.value",
    },
    {
      name: "a cover image URL with an uppercase scheme",
      metadata: createMetadata(
        {},
        { coverImage: { url: "Ar://cover", type: MediaImageMimeType.PNG } },
      ),
      path: "content.coverImage.url",
    },
    {
      name: "a cover image URL without //",
      metadata: createMetadata(
        {},
        { coverImage: { url: "ar:cover", type: MediaImageMimeType.PNG } },
      ),
      path: "content.coverImage.url",
    },
    {
      name: "a cover image URL without an id",
      metadata: createMetadata(
        {},
        { coverImage: { url: "ar://", type: MediaImageMimeType.PNG } },
      ),
      path: "content.coverImage.url",
    },
    {
      name: "a canonical URI with an uppercase scheme",
      metadata: createMetadata(
        {},
        { canonicalUri: "HTTPS://example.com/original" },
      ),
      path: "content.canonicalUri",
    },
    {
      name: "a canonical URI with a space",
      metadata: createMetadata(
        {},
        { canonicalUri: "https://example.com/an original" },
      ),
      path: "content.canonicalUri",
    },
    // The URL check would trim these and drop the line break.
    {
      name: "a canonical URI with a trailing space",
      metadata: createMetadata(
        {},
        { canonicalUri: "https://example.com/original " },
      ),
      path: "content.canonicalUri",
    },
    {
      name: "a canonical URI with a leading space",
      metadata: createMetadata(
        {},
        { canonicalUri: " https://example.com/original" },
      ),
      path: "content.canonicalUri",
    },
    {
      name: "a cover image URL with a line break",
      metadata: createMetadata(
        {},
        { coverImage: { url: "ar://co\nver", type: MediaImageMimeType.PNG } },
      ),
      path: "content.coverImage.url",
    },
  ])("rejects $name", ({ metadata, path }) => {
    expect(new Set(issuePaths(metadata))).toStrictEqual(new Set([path]));
  });
});

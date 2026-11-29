import { describe, expect, it } from "vite-plus/test";
import type { PostMetadata } from "./post.js";
import { PostMetadataSchemaId } from "./config.js";
import { MediaImageMimeType } from "./media.js";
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
    publishedAt: "2026-11-24T10:00:00.000Z",
    ...contentOverrides,
  },
});

const coverImage = (
  overrides: Partial<NonNullable<PostMetadata["content"]["coverImage"]>> = {},
): NonNullable<PostMetadata["content"]["coverImage"]> => ({
  url: "ar://cover-transaction-id",
  type: MediaImageMimeType.PNG,
  width: 1200,
  height: 630,
  ...overrides,
});

/** Metadata with `attributes` or a `coverImage` as given, typed or not. */
const withContent = (content: {
  readonly attributes?: unknown;
  readonly coverImage?: unknown;
}) => {
  const metadata = createMetadata();

  return { ...metadata, content: { ...metadata.content, ...content } };
};

/** `count` attributes, cycling through the value types. */
const manyAttributes = (count: number) =>
  Object.fromEntries(
    Array.from({ length: count }, (_, index) => [
      `key-${index}`,
      [`value-${index}`, index, index % 2 === 0][index % 3],
    ]),
  );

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
            previousVersion: "a".repeat(100),
            metaTitle: "a".repeat(100),
            metaDescription: "a".repeat(250),
            canonicalUri: `https://example.com/${"a".repeat(2028)}`,
            attributes: {
              ["a".repeat(100)]: "a".repeat(1000),
              count: 1.5,
              featured: false,
            },
            coverImage: coverImage({ alt: "a".repeat(1000) }),
          },
        ),
      ),
    ).toStrictEqual([]);
  });

  it("accepts up to 20 attributes", () => {
    expect(
      issuePaths(withContent({ attributes: manyAttributes(20) })),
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
      name: "a previous version over 100 characters",
      metadata: createMetadata({}, { previousVersion: "a".repeat(101) }),
      path: "content.previousVersion",
    },
    {
      name: "an attribute value over 1000 characters",
      metadata: withContent({ attributes: { other: "a".repeat(1001) } }),
      path: "content.attributes.other",
    },
    {
      name: "an attribute value that is not a string, number or boolean",
      metadata: withContent({ attributes: { other: { nested: true } } }),
      path: "content.attributes.other",
    },
    {
      name: "a null attribute value",
      metadata: withContent({ attributes: { other: null } }),
      path: "content.attributes.other",
    },
    {
      name: "an empty attribute key",
      metadata: withContent({ attributes: { "": "value" } }),
      path: "content.attributes.",
    },
    // JavaScript would put it first, out of the canonical key order.
    {
      name: "an attribute key of digits only",
      metadata: withContent({ attributes: { "2026": "value" } }),
      path: "content.attributes.2026",
    },
    {
      name: "empty attributes",
      metadata: withContent({ attributes: {} }),
      path: "content.attributes",
    },
    {
      name: "more than 20 attributes",
      metadata: withContent({ attributes: manyAttributes(21) }),
      path: "content.attributes",
    },
    // `z.record` would drop it, and the signed JSON wouldn't verify.
    {
      name: "a __proto__ attribute key",
      metadata: withContent({
        attributes: JSON.parse('{"__proto__":"x","source":"a"}'),
      }),
      path: "content.attributes.__proto__",
    },
    {
      name: "an attribute key over 100 characters",
      metadata: withContent({ attributes: { ["a".repeat(101)]: "value" } }),
      path: `content.attributes.${"a".repeat(101)}`,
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
      name: "a canonical URI over 2048 characters",
      metadata: createMetadata(
        {},
        { canonicalUri: `https://example.com/${"a".repeat(2029)}` },
      ),
      path: "content.canonicalUri",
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
      name: "a cover image alt over 1000 characters",
      metadata: createMetadata(
        {},
        { coverImage: coverImage({ alt: "a".repeat(1001) }) },
      ),
      path: "content.coverImage.alt",
    },
    {
      name: "a cover image with an unknown key",
      metadata: withContent({
        coverImage: { ...coverImage(), caption: "Unknown" },
      }),
      path: "content.coverImage",
    },
    {
      name: "a cover image with another MIME type",
      metadata: withContent({
        coverImage: { ...coverImage(), type: "image/svg+xml" },
      }),
      path: "content.coverImage.type",
    },
    {
      name: "a cover image URL with another scheme",
      metadata: createMetadata(
        {},
        { coverImage: coverImage({ url: "data:image/png;base64,AAAA" }) },
      ),
      path: "content.coverImage.url",
    },
    {
      name: "a cover image URL with an uppercase scheme",
      metadata: createMetadata(
        {},
        { coverImage: coverImage({ url: "Ar://cover" }) },
      ),
      path: "content.coverImage.url",
    },
    {
      name: "a cover image URL without //",
      metadata: createMetadata(
        {},
        { coverImage: coverImage({ url: "ar:cover" }) },
      ),
      path: "content.coverImage.url",
    },
    {
      name: "a cover image URL without an id",
      metadata: createMetadata(
        {},
        { coverImage: coverImage({ url: "ar://" }) },
      ),
      path: "content.coverImage.url",
    },
    {
      name: "a cover image URL with a line break",
      metadata: createMetadata(
        {},
        { coverImage: coverImage({ url: "ar://co\nver" }) },
      ),
      path: "content.coverImage.url",
    },
  ])("rejects $name", ({ metadata, path }) => {
    expect(new Set(issuePaths(metadata))).toStrictEqual(new Set([path]));
  });
});

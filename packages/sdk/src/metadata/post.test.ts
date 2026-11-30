import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import type { PostMetadata } from "./post.js";
import { generatePostJsonSchema } from "../../scripts/generate-post-json-schema.js";
import { PostMetadataSchemaId } from "./config.js";
import { MediaImageMimeType } from "./media.js";
import {
  ContentWarning,
  createPostMetadata,
  PostMetadataSchema,
  SignedPostMetadataSchema,
  UnsignedPostMetadataSchema,
} from "./post.js";
import { ValidationError } from "./utils.js";

const createMetadata = (
  overrides: Partial<PostMetadata> = {},
  contentOverrides: Partial<PostMetadata["content"]> = {},
): PostMetadata => ({
  $schema: PostMetadataSchemaId.LATEST,
  ...overrides,
  content: {
    id: "post-id",
    author: "SP2PT21HM9BNTN8JNQ5CV5YKDGXDSMPPS8JF7TC39",
    title: "A title",
    body: "Some **Markdown**.",
    ...contentOverrides,
  },
});

/** Metadata with `attributes` as given, typed or not. */
const withAttributes = (attributes: unknown) => {
  const metadata = createMetadata();

  return { ...metadata, content: { ...metadata.content, attributes } };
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
            id: "a".repeat(128),
            title: "a".repeat(300),
            excerpt: "a".repeat(1000),
            metaTitle: "a".repeat(100),
            metaDescription: "a".repeat(250),
            canonicalUri: `https://example.com/${"a".repeat(2028)}`,
            locale: "zh-Hant-TW",
            attributes: {
              ["a".repeat(100)]: "a".repeat(1000),
              count: 1.5,
              featured: false,
            },
            coverImage: {
              url: "ar://cover-transaction-id",
              type: MediaImageMimeType.PNG,
              alt: "a".repeat(1000),
            },
            tags: ["bitcoin", "stacks"],
            contentWarning: ContentWarning.NSFW,
          },
        ),
      ),
    ).toStrictEqual([]);
  });

  it("accepts up to 20 attributes", () => {
    expect(issuePaths(withAttributes(manyAttributes(20)))).toStrictEqual([]);
  });

  // Leading zero digits are dropped from c32check, and each leading zero byte
  // is one `0`: a hash160 starting with 0x01 has 37 characters after the
  // version, two zero bytes give 36, and an all-zero hash160 27.
  it.each([
    "SPTQAXBNENTQAXBNENTQAXBNENTQAXBNF8JV03X",
    "SP00DBNENTQAXBNENTQAXBNENTQAXBNESMBTFT",
    "SP000000000000000000002Q6VF78",
    "ST2PT21HM9BNTN8JNQ5CV5YKDGXDSMPPS8J9VSX0W",
  ])("accepts the author %s", (author) => {
    expect(issuePaths(createMetadata({}, { author }))).toStrictEqual([]);
  });

  it.each([
    {
      name: "an author that is not a Stacks address",
      metadata: createMetadata({}, { author: "not-an-address" }),
      path: "content.author",
    },
    {
      name: "an author address with a wrong checksum",
      metadata: createMetadata(
        {},
        { author: "SP2PT21HM9BNTN8JNQ5CV5YKDGXDSMPPS8JF7TC38" },
      ),
      path: "content.author",
    },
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
      metadata: withAttributes({ other: "a".repeat(1001) }),
      path: "content.attributes.other",
    },
    {
      name: "an attribute value that is not a string, number or boolean",
      metadata: withAttributes({ other: { nested: true } }),
      path: "content.attributes.other",
    },
    {
      name: "a null attribute value",
      metadata: withAttributes({ other: null }),
      path: "content.attributes.other",
    },
    {
      name: "an empty attribute key",
      metadata: withAttributes({ "": "value" }),
      path: "content.attributes.",
    },
    {
      name: "empty attributes",
      metadata: withAttributes({}),
      path: "content.attributes",
    },
    {
      name: "more than 20 attributes",
      metadata: withAttributes(manyAttributes(21)),
      path: "content.attributes",
    },
    // `z.record` would drop it, and the signed JSON wouldn't verify.
    {
      name: "a __proto__ attribute key",
      metadata: withAttributes(JSON.parse('{"__proto__":"x","source":"a"}')),
      path: "content.attributes.__proto__",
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
      name: "a cover image with an unknown key",
      metadata: {
        ...createMetadata(),
        content: {
          ...createMetadata().content,
          coverImage: {
            url: "ar://cover",
            type: MediaImageMimeType.PNG,
            caption: "Unknown",
          },
        },
      },
      path: "content.coverImage",
    },
    {
      name: "a cover image with another MIME type",
      metadata: {
        ...createMetadata(),
        content: {
          ...createMetadata().content,
          coverImage: { url: "ar://cover", type: "image/svg+xml" },
        },
      },
      path: "content.coverImage.type",
    },
    {
      name: "an attribute key over 100 characters",
      metadata: withAttributes({ ["a".repeat(101)]: "value" }),
      path: `content.attributes.${"a".repeat(101)}`,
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
      name: "an id over 128 characters",
      metadata: createMetadata({}, { id: "a".repeat(129) }),
      path: "content.id",
    },
    {
      name: "an id with whitespace",
      metadata: createMetadata({}, { id: "post id" }),
      path: "content.id",
    },
    {
      name: "a whitespace-only title",
      metadata: createMetadata({}, { title: "   " }),
      path: "content.title",
    },
    {
      name: "a whitespace-only body",
      metadata: createMetadata({}, { body: " \n\t " }),
      path: "content.body",
    },
    {
      name: "an empty excerpt",
      metadata: createMetadata({}, { excerpt: "" }),
      path: "content.excerpt",
    },
    {
      name: "a whitespace-only excerpt",
      metadata: createMetadata({}, { excerpt: "   " }),
      path: "content.excerpt",
    },
    {
      name: "an empty metaTitle",
      metadata: createMetadata({}, { metaTitle: "" }),
      path: "content.metaTitle",
    },
    {
      name: "a whitespace-only metaDescription",
      metadata: createMetadata({}, { metaDescription: "   " }),
      path: "content.metaDescription",
    },
    {
      name: "an invalid locale",
      metadata: createMetadata({}, { locale: "not_a_locale" }),
      path: "content.locale",
    },
    {
      name: "duplicate tags",
      metadata: createMetadata({}, { tags: ["web3", "web3"] }),
      path: "content.tags",
    },
    {
      name: "an unknown key on content",
      metadata: {
        ...createMetadata(),
        content: {
          ...createMetadata().content,
          unknownField: "nope",
        },
      },
      path: "content",
    },
    {
      name: "an unknown top-level key",
      metadata: {
        ...createMetadata(),
        extra: "nope",
      },
      path: "",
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

  it("distinguishes UnsignedPostMetadataSchema and SignedPostMetadataSchema", () => {
    const unsigned = createMetadata();
    const signed = createMetadata({ signature: "a".repeat(130) });

    expect(UnsignedPostMetadataSchema.safeParse(unsigned).success).toBe(true);
    expect(UnsignedPostMetadataSchema.safeParse(signed).success).toBe(false);

    expect(SignedPostMetadataSchema.safeParse(unsigned).success).toBe(false);
    expect(SignedPostMetadataSchema.safeParse(signed).success).toBe(true);

    expect(() =>
      createPostMetadata({
        ...unsigned,
        content: { ...unsigned.content, title: "   " },
      }),
    ).toThrow(ValidationError);
  });

  it("keeps jsonschemas/posts/1.0.0.json in sync with PostMetadataSchema", () => {
    const schemaPath = new URL(
      "../../jsonschemas/posts/1.0.0.json",
      import.meta.url,
    );
    const committed: unknown = JSON.parse(readFileSync(schemaPath, "utf8"));
    const generated = generatePostJsonSchema();

    expect(committed).toStrictEqual(generated);
    expect(generated.$id).toBe(PostMetadataSchemaId.V1_0_0);
    expect(generated.title).toBe("Sigle Post Metadata");
    expect(generated.description).toBeTruthy();
  });
});

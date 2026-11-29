import { z } from "zod";
import type { MediaImageMetadata } from "./media.js";
import { SignatureSchema, StacksAddressSchema, TagSchema } from "./common.js";
import { PostMetadataSchemaId } from "./config.js";
import { POST_METADATA_LIMITS, urlWithSchemes } from "./limits.js";
import { MediaImageMetadataSchema } from "./media.js";
import { evaluate } from "./utils.js";

export enum ContentWarning {
  NSFW = "NSFW",
  SENSITIVE = "SENSITIVE",
  SPOILER = "SPOILER",
}

/** The value of a post attribute. */
export type PostAttributeValue = string | number | boolean;

/** Attributes of a post, by key. */
export type PostAttributes = Record<string, PostAttributeValue>;

const PostAttributesRecordSchema = z
  .record(
    z
      .string()
      .min(1)
      .max(POST_METADATA_LIMITS.attributeKey)
      .meta({ not: { const: "__proto__" } }),
    // Numbers are finite: zod rejects `Infinity` and `NaN`.
    z.union([
      z.string().max(POST_METADATA_LIMITS.attributeValue),
      z.number(),
      z.boolean(),
    ]),
  )
  .refine(
    (attributes) => {
      const count = Object.keys(attributes).length;

      return count >= 1 && count <= POST_METADATA_LIMITS.attributes;
    },
    {
      message: `Expected 1 to ${POST_METADATA_LIMITS.attributes} attributes`,
    },
  )
  // The JSON Schema can't carry the refinement, these say the same.
  .meta({ minProperties: 1, maxProperties: POST_METADATA_LIMITS.attributes });

// `z.record` drops a `__proto__` key without checking it, so the server would
// verify the signature over JSON without the key the author signed. The raw
// input is checked first, and the key rejected.
export const PostAttributesSchema = z.preprocess((input, ctx) => {
  if (
    typeof input === "object" &&
    input !== null &&
    Object.hasOwn(input, "__proto__")
  ) {
    ctx.issues.push({
      code: "custom",
      message: "Expected an attribute key other than __proto__",
      input,
      path: ["__proto__"],
    });
  }

  return input;
}, PostAttributesRecordSchema);

export const ContentWarningSchema = z.enum(ContentWarning).meta({
  description:
    "Optional content warning label (uppercase in signed metadata: `NSFW`, `SENSITIVE`, or `SPOILER`).",
});

// A type, not an interface, so it fits the `Record<string, unknown>` content
// `verifyMetadataSignature` takes.
export type PostMetadataDetails = {
  /**
   * Random id also used in the url
   * Have to be unique on sigle. Use a UUID if unsure.
   */
  id: string;
  /**
   * The Stacks address of the author, the wallet that signs the post.
   */
  author: string;
  /**
   * Post title
   */
  title: string;
  /**
   * Markdown content
   */
  content: string;
  /**
   * A short plain text summary of the content, shown in post lists.
   */
  excerpt: string;
  /**
   * Title for search engines and link previews, `title` when omitted.
   */
  metaTitle?: string;
  /**
   * Description for search engines and link previews, `excerpt` when omitted.
   */
  metaDescription?: string;
  /**
   * The original web page of the post, when it was first published elsewhere.
   */
  canonicalUri?: string;
  /**
   * Attributes that can be used to store any additional information that is not supported by the standard.
   */
  attributes?: PostAttributes;
  /**
   * The cover image
   */
  coverImage?: MediaImageMetadata;
  /**
   * An arbitrary list of tags.
   */
  tags?: Array<string>;
  /**
   * Specify a content warning
   */
  contentWarning?: ContentWarning;
};

export const PostMetadataDetailsSchema = z
  .object({
    id: z.string().min(1).meta({
      description:
        "Unique identifier of the post (matches the draft ID when publishing via the API).",
    }),
    author: StacksAddressSchema.meta({
      description:
        "Stacks address of the author, the wallet that signs the post.",
    }),
    title: z.string().min(1).max(POST_METADATA_LIMITS.title).meta({
      description: "Post title.",
    }),
    content: z.string().min(1).max(POST_METADATA_LIMITS.content).meta({
      description: "Markdown body of the post.",
    }),
    excerpt: z.string().max(POST_METADATA_LIMITS.excerpt).meta({
      description: "Short plain-text summary shown in post lists.",
    }),
    metaTitle: z.string().max(POST_METADATA_LIMITS.metaTitle).optional().meta({
      description:
        "Title for search engines and link previews, `title` when omitted.",
    }),
    metaDescription: z
      .string()
      .max(POST_METADATA_LIMITS.metaDescription)
      .optional()
      .meta({
        description:
          "Description for search engines and link previews, `excerpt` when omitted.",
      }),
    canonicalUri: urlWithSchemes(
      ["http", "https"],
      POST_METADATA_LIMITS.canonicalUri,
    )
      .optional()
      .meta({
        description:
          "HTTP(S) URL of the original web page of the post, when it was first published elsewhere.",
      }),
    attributes: PostAttributesSchema.optional().meta({
      description:
        "Key-value attributes for information the other fields do not cover: strings, numbers or booleans.",
    }),
    coverImage: MediaImageMetadataSchema.optional().meta({
      description: "Cover image metadata.",
    }),
    tags: TagSchema.array()
      .min(1)
      .max(POST_METADATA_LIMITS.tags)
      .optional()
      .meta({
        description: "List of topic tags.",
      }),
    contentWarning: ContentWarningSchema.optional(),
  })
  .meta({
    description: "Post content and metadata signed by the author.",
  });

export type PostMetadata = {
  /**
   * The schema id.
   */
  $schema: PostMetadataSchemaId.LATEST;
  /**
   * The metadata details.
   */
  content: PostMetadataDetails;
  /**
   * The author's Stacks wallet signature of `JSON.stringify` of this metadata
   * without `signature`, as returned by `createPostMetadata` (keys in schema
   * order, unknown keys removed).
   */
  signature?: string;
};

export const PostMetadataSchema = z.object({
  $schema: z.literal(PostMetadataSchemaId.LATEST).meta({
    description: "JSON Schema URI identifying this post metadata version.",
  }),
  content: PostMetadataDetailsSchema,
  signature: SignatureSchema.optional(),
});

export function createPostMetadata(data: PostMetadata): PostMetadata {
  return evaluate(PostMetadataSchema.safeParse(data));
}

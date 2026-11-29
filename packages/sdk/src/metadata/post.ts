import { z } from "zod";
import type { MediaImageMetadata } from "./media.js";
import { SignatureSchema, TagSchema } from "./common.js";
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
      // JavaScript objects order integer-like keys first, which would break
      // the sorted keys of the canonical JSON the author signs.
      .regex(/\D/, { message: "Expected a key that is not only digits" })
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

export interface PostMetadataDetails {
  /**
   * The post id, the same for every revision of the post. Sigle uses it in
   * the post URL.
   */
  id: string;
  /**
   * Post title.
   */
  title: string;
  /**
   * Markdown content.
   */
  content: string;
  /**
   * A short plain text summary of the content, shown in post lists.
   */
  excerpt: string;
  /**
   * When the author published this revision, as an ISO 8601 date.
   */
  publishedAt: string;
  /**
   * The Arweave transaction id of the revision this one replaces.
   */
  previousVersion?: string;
  /**
   * The cover image.
   */
  coverImage?: MediaImageMetadata;
  /**
   * An arbitrary list of tags.
   */
  tags?: Array<string>;
  /**
   * The language of the content, as a BCP 47 tag such as `en`.
   */
  language?: string;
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
   * Specify a content warning.
   */
  contentWarning?: ContentWarning;
  /**
   * Attributes that can be used to store any additional information that is not supported by the standard.
   */
  attributes?: PostAttributes;
}

export const PostMetadataDetailsSchema = z
  .object({
    id: z.string().min(1).meta({
      description:
        "The post id, the same for every revision of the post. Sigle uses it in the post URL.",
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
    publishedAt: z.iso.datetime().meta({
      description:
        "When the author published this revision, as an ISO 8601 date.",
    }),
    previousVersion: z
      .string()
      .min(1)
      .max(POST_METADATA_LIMITS.previousVersion)
      .optional()
      .meta({
        description:
          "The Arweave transaction id of the revision this one replaces.",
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
    language: z.string().min(2).max(35).optional().meta({
      description: "The language of the content, as a BCP 47 tag such as `en`.",
    }),
    metaTitle: z
      .string()
      .min(1)
      .max(POST_METADATA_LIMITS.metaTitle)
      .optional()
      .meta({
        description:
          "Title for search engines and link previews, `title` when omitted.",
      }),
    metaDescription: z
      .string()
      .min(1)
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
    contentWarning: ContentWarningSchema.optional(),
    attributes: PostAttributesSchema.optional().meta({
      description:
        "Key-value attributes for information the other fields do not cover: strings, numbers or booleans.",
    }),
  })
  .meta({
    description: "Post content and metadata signed by the author.",
  });

export interface PostMetadata {
  /**
   * The schema id.
   */
  $schema: PostMetadataSchemaId.LATEST;
  /**
   * The metadata details.
   */
  content: PostMetadataDetails;
  /**
   * The author's SIP-018 signature of the metadata, see
   * `postSignatureMessage`.
   */
  signature?: string;
}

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

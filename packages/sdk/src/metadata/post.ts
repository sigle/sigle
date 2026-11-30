import { z } from "zod";
import {
  LocaleSchema,
  SignatureSchema,
  StacksAddressSchema,
  TagSchema,
} from "./common.js";
import { PostMetadataSchemaId } from "./config.js";
import { POST_METADATA_LIMITS, urlWithSchemes } from "./limits.js";
import { MediaImageMetadataSchema } from "./media.js";
import { evaluate } from "./utils.js";

export const ContentWarning = {
  NSFW: "NSFW",
  SENSITIVE: "SENSITIVE",
  SPOILER: "SPOILER",
} as const;

export type ContentWarning =
  (typeof ContentWarning)[keyof typeof ContentWarning];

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

const PostTagsSchema = TagSchema.array()
  .min(1)
  .max(POST_METADATA_LIMITS.tags)
  .refine((tags) => new Set(tags).size === tags.length, {
    message: "Expected unique tags",
  })
  // The JSON Schema can't carry the refinement, this says the same.
  .meta({ uniqueItems: true });

export const PostMetadataDetailsSchema = z
  .strictObject({
    id: z
      .string()
      .min(1)
      .max(POST_METADATA_LIMITS.id)
      .regex(/^\S+$/, {
        message: "Expected an id without whitespace",
      })
      .meta({
        description:
          "Unique identifier of the post (matches the draft ID when publishing via the API).",
      }),
    author: StacksAddressSchema.meta({
      description:
        "Stacks address of the author, the wallet that signs the post.",
    }),
    title: z
      .string()
      .min(1)
      .max(POST_METADATA_LIMITS.title)
      .regex(/\S/, {
        message: "Expected a title that is not only whitespace",
      })
      .meta({
        description: "Post title.",
      }),
    body: z
      .string()
      .min(1)
      .max(POST_METADATA_LIMITS.body)
      .regex(/\S/, {
        message: "Expected a body that is not only whitespace",
      })
      .meta({
        description: "Markdown body of the post.",
      }),
    excerpt: z
      .string()
      .min(1)
      .max(POST_METADATA_LIMITS.excerpt)
      .regex(/\S/, {
        message: "Expected an excerpt that is not only whitespace",
      })
      .optional()
      .meta({
        description: "Short plain-text summary shown in post lists.",
      }),
    metaTitle: z
      .string()
      .min(1)
      .max(POST_METADATA_LIMITS.metaTitle)
      .regex(/\S/, {
        message: "Expected a metaTitle that is not only whitespace",
      })
      .optional()
      .meta({
        description:
          "Title for search engines and link previews, `title` when omitted.",
      }),
    metaDescription: z
      .string()
      .min(1)
      .max(POST_METADATA_LIMITS.metaDescription)
      .regex(/\S/, {
        message: "Expected a metaDescription that is not only whitespace",
      })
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
    locale: LocaleSchema.optional(),
    attributes: PostAttributesSchema.optional().meta({
      description:
        "Key-value attributes for information the other fields do not cover: strings, numbers or booleans.",
    }),
    coverImage: MediaImageMetadataSchema.optional().meta({
      description: "Cover image metadata.",
    }),
    tags: PostTagsSchema.optional().meta({
      description: "List of topic tags.",
    }),
    contentWarning: ContentWarningSchema.optional(),
  })
  .meta({
    description: "Post content and metadata signed by the author.",
  });

const PostSchemaUriSchema = z.literal(PostMetadataSchemaId.LATEST).meta({
  description: "JSON Schema URI identifying this post metadata version.",
});

export const UnsignedPostMetadataSchema = z.strictObject({
  $schema: PostSchemaUriSchema,
  content: PostMetadataDetailsSchema,
});

export const SignedPostMetadataSchema = z.strictObject({
  $schema: PostSchemaUriSchema,
  content: PostMetadataDetailsSchema,
  signature: SignatureSchema,
});

export const PostMetadataSchema = z.strictObject({
  $schema: PostSchemaUriSchema,
  content: PostMetadataDetailsSchema,
  signature: SignatureSchema.optional(),
});

export type PostMetadataDetails = z.infer<typeof PostMetadataDetailsSchema>;

export type UnsignedPostMetadata = z.infer<typeof UnsignedPostMetadataSchema>;

export type SignedPostMetadata = z.infer<typeof SignedPostMetadataSchema>;

export type PostMetadata = z.infer<typeof PostMetadataSchema>;

export function createPostMetadata(data: PostMetadata): PostMetadata {
  return evaluate(PostMetadataSchema.safeParse(data));
}

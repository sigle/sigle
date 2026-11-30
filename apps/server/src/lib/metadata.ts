import { SignedPostMetadataSchema } from "@sigle/sdk";
import { excerptFromMarkdown } from "@/lib/excerpt";
import { fromZod } from "@/lib/zod-schema";

/**
 * Signed metadata formats are defined in `@sigle/sdk` (and published as JSON
 * schemas), so the zod schemas are reused instead of being mirrored in Effect.
 *
 * The API only accepts signed metadata, so `SignedPostMetadataSchema` is used
 * directly, and the OpenAPI specification and generated SDK reflect it.
 */
export const PostMetadata = fromZod(SignedPostMetadataSchema, {
  identifier: "PostMetadata",
  description: "Wallet-signed post metadata uploaded to Arweave.",
});

/** The post columns a signed metadata fills in. */
export const postFieldsFromMetadata = (metadata: typeof PostMetadata.Type) => {
  const version = (metadata.$schema.split("/").at(-1) ?? "1.0.0").replace(
    ".json",
    "",
  );

  return {
    title: metadata.content.title,
    content: metadata.content.body,
    // Generated from the signed body, not part of the metadata.
    excerpt: excerptFromMarkdown(metadata.content.body),
    metaTitle: metadata.content.metaTitle ?? null,
    metaDescription: metadata.content.metaDescription ?? null,
    canonicalUri: metadata.content.canonicalUri ?? null,
    coverImage: metadata.content.coverImage?.url ?? null,
    tags: metadata.content.tags ?? [],
    version,
  };
};

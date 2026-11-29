import { z } from "zod";

/**
 * Size limits of the post metadata format, in characters for strings. Sigle
 * holds its drafts to the same limits, so a draft that saves can be published.
 */
export const POST_METADATA_LIMITS = {
  title: 300,
  // Markdown, with images embedded by URL, not inline.
  content: 1_000_000,
  // Sigle's editor sends the first 350 characters of the text.
  excerpt: 1000,
  metaTitle: 100,
  metaDescription: 250,
  canonicalUri: 2048,
  coverImage: 2048,
  // The cover image's alt text.
  alt: 1000,
  tags: 5,
  tag: 50,
  attributes: 20,
  attributeKey: 100,
  attributeValue: 1000,
  // An Arweave transaction id is 43 characters.
  previousVersion: 100,
} as const;

/**
 * A URL with one of the given schemes, such as `["http", "https"]`, in
 * lowercase and followed by `://` and a non-empty rest. Readers resolve
 * `ar://<id>` and `ipfs://<cid>` through a gateway, which `ar:<id>`, `ar://`
 * and `Ar://<id>` would break. The rule is also the `pattern` of the JSON
 * Schema, next to the `uri` format.
 *
 * The pattern is checked first: the URL check trims the value and drops tabs
 * and line breaks from it, so after it `"ar://co\nver "` would pass as
 * `"ar://cover"`, which the JSON Schema rejects.
 */
export const urlWithSchemes = (schemes: Array<string>, maxLength: number) =>
  z
    .string()
    .regex(new RegExp(`^(?:${schemes.join("|")}):\\/\\/\\S+$`), {
      message: `Expected a ${schemes.map((scheme) => `${scheme}://`).join(", ")} URL`,
    })
    .max(maxLength)
    .url({ protocol: new RegExp(`^(?:${schemes.join("|")})$`) })
    .meta({ format: "uri" });

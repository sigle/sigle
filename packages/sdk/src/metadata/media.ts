import { z } from "zod";
import { POST_METADATA_LIMITS, urlWithSchemes } from "./limits.js";

export const MediaImageMetadataSchema = z.strictObject({
  // Readers resolve `ipfs://` and `ar://` URLs through a gateway.
  url: urlWithSchemes(
    ["http", "https", "ipfs", "ar"],
    POST_METADATA_LIMITS.coverImage,
  ).meta({
    description: "Image URL (`http(s)://`, `ipfs://`, or `ar://`).",
  }),
  alt: z
    .string()
    .min(1)
    .max(POST_METADATA_LIMITS.alt)
    .regex(/\S/, {
      message: "Expected alt text that is not only whitespace",
    })
    .optional()
    .meta({
      description: "Alternative text for accessibility.",
    }),
});

export type MediaImageMetadata = z.infer<typeof MediaImageMetadataSchema>;

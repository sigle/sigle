import { z } from "zod";
import { POST_METADATA_LIMITS, urlWithSchemes } from "./limits.js";

export const MediaImageMimeType = {
  GIF: "image/gif",
  JPEG: "image/jpeg",
  PNG: "image/png",
  WEBP: "image/webp",
} as const;

export type MediaImageMimeType =
  (typeof MediaImageMimeType)[keyof typeof MediaImageMimeType];

export const MediaImageMetadataSchema = z.strictObject({
  // Readers resolve `ipfs://` and `ar://` URLs through a gateway.
  url: urlWithSchemes(
    ["http", "https", "ipfs", "ar"],
    POST_METADATA_LIMITS.coverImage,
  ).meta({
    description: "Image URL (`http(s)://`, `ipfs://`, or `ar://`).",
  }),
  type: z.enum(MediaImageMimeType).meta({
    description: "MIME type of the image.",
  }),
  // The size lets readers lay the image out before it loads.
  width: z.int().positive().meta({
    description: "The width of the image in pixels.",
  }),
  height: z.int().positive().meta({
    description: "The height of the image in pixels.",
  }),
  alt: z.string().max(POST_METADATA_LIMITS.alt).optional().meta({
    description: "Alternative text for accessibility.",
  }),
});

export type MediaImageMetadata = z.infer<typeof MediaImageMetadataSchema>;

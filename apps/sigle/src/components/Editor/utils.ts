import type { MediaImageMetadata, PostMetadata } from "@sigle/sdk";
import {
  createPostMetadata,
  MediaImageMimeType,
  PostMetadataSchemaId,
} from "@sigle/sdk";
import { fileTypeFromBuffer } from "file-type";
import { CONTENT_WARNINGS } from "@/lib/content-warning";
import { resolveImageUrl } from "@/lib/images";
import type { EditorPostFormData } from "./EditorFormProvider";

const getImageMediaMetadata = async (
  url: string,
): Promise<MediaImageMetadata> => {
  const response = await fetch(resolveImageUrl(url, { gateway: true }));
  const arrayBuffer = await response.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  const contentType = await fileTypeFromBuffer(buffer);
  let type: MediaImageMimeType;

  switch (contentType?.mime) {
    case "image/jpeg":
      type = MediaImageMimeType.JPEG;
      break;
    case "image/png":
      type = MediaImageMimeType.PNG;
      break;
    case "image/webp":
      type = MediaImageMimeType.WEBP;
      break;
    default:
      throw new Error(`Image type "${contentType?.mime}" is not supported`);
  }

  return {
    url,
    type,
  };
};

export const generateSigleMetadataFromForm = async ({
  postId,
  author,
  post,
}: {
  postId: string;
  // The Stacks address of the wallet that signs the post.
  author: string;
  post: EditorPostFormData;
}): Promise<PostMetadata> => {
  const coverImage = post.coverImage
    ? await getImageMediaMetadata(post.coverImage)
    : undefined;

  const metadata = createPostMetadata({
    $schema: PostMetadataSchemaId.LATEST,
    content: {
      id: postId,
      author,
      title: post.title,
      body: post.content,
      // Empty fields are left out of the signed metadata.
      metaTitle: post.metaTitle?.trim() || undefined,
      metaDescription: post.metaDescription?.trim() || undefined,
      canonicalUri: post.canonicalUri || undefined,
      coverImage,
      tags: (post.tags?.length || 0) > 0 ? post.tags : undefined,
      contentWarning: post.contentWarning
        ? CONTENT_WARNINGS[post.contentWarning].metadata
        : undefined,
    },
  });

  return metadata;
};

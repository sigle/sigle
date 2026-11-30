import type { PostMetadata } from "@sigle/sdk";
import { createPostMetadata, PostMetadataSchemaId } from "@sigle/sdk";
import { CONTENT_WARNINGS } from "@/lib/content-warning";
import type { EditorPostFormData } from "./EditorFormProvider";

export const generateSigleMetadataFromForm = ({
  postId,
  author,
  post,
}: {
  postId: string;
  // The Stacks address of the wallet that signs the post.
  author: string;
  post: EditorPostFormData;
}): PostMetadata => {
  return createPostMetadata({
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
      coverImage: post.coverImage ? { url: post.coverImage } : undefined,
      tags: (post.tags?.length || 0) > 0 ? post.tags : undefined,
      contentWarning: post.contentWarning
        ? CONTENT_WARNINGS[post.contentWarning].metadata
        : undefined,
    },
  });
};

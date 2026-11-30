export const SchemasRoot = "https://json-schemas.sigle.io";

export const PostMetadataSchemaId = {
  V1_0_0: `${SchemasRoot}/posts/1.0.0.json`,
  LATEST: `${SchemasRoot}/posts/1.0.0.json`,
} as const;

export type PostMetadataSchemaId =
  (typeof PostMetadataSchemaId)[keyof typeof PostMetadataSchemaId];

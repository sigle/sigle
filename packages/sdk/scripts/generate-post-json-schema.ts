import * as z from "zod";
import { PostMetadataSchema, PostMetadataSchemaId } from "../src/index.js";

export const generatePostJsonSchema = () => {
  const { $schema, ...rest } = z.toJSONSchema(PostMetadataSchema, {
    target: "draft-2020-12",
  });

  return {
    $schema,
    $id: PostMetadataSchemaId.V1_0_0,
    title: "Sigle Post Metadata",
    description:
      "Schema for wallet-signed Sigle post metadata documents stored on Arweave.",
    ...rest,
  };
};

import type { Result } from "better-result";
import { bytesToHex } from "@stacks/common";
import { hashMessage } from "@stacks/encryption";
import {
  privateKeyToPublic,
  publicKeyToAddress,
  signMessageHashRsv,
} from "@stacks/transactions";
import { matchError } from "better-result";
import { describe, expect, it } from "vite-plus/test";
import type { PostMetadata } from "./post.js";
import type { VerifyMetadataSignatureResult } from "./verify-metadata-signature.js";
import { serializeMetadataForSigning } from "./canonicalize.js";
import { PostMetadataSchemaId } from "./config.js";
import { InvalidSignatureError } from "./errors.js";
import { verifyMetadataSignature } from "./verify-metadata-signature.js";

// Consistent test private key (valid 32-byte hex + compressed byte)
const TEST_PRIVATE_KEY =
  "7287ba251d44a4d3fd9276c88ce3476c5aa9c784807a54ec29d5fa0605340d0f01";

const TEST_PUBLIC_KEY = String(privateKeyToPublic(TEST_PRIVATE_KEY));

const EXPECTED_MAINNET_ADDRESS = publicKeyToAddress(TEST_PUBLIC_KEY, "mainnet");

const EXPECTED_TESTNET_ADDRESS = publicKeyToAddress(TEST_PUBLIC_KEY, "testnet");

function unwrapErr<T, E>(result: Result<T, E>): E {
  if (result.isErr()) {
    return result.error;
  }

  throw new Error("Expected an error result");
}

function createSignedPostMetadata(
  contentOverrides?: Partial<PostMetadata["content"]>,
): PostMetadata {
  const metadataWithoutSignature = {
    $schema: PostMetadataSchemaId.LATEST,
    content: {
      id: "post-test-123",
      author: EXPECTED_MAINNET_ADDRESS,
      title: "Hello World",
      content: "# Content here",
      excerpt: "Content here",
      ...contentOverrides,
    },
  };

  const message = serializeMetadataForSigning(metadataWithoutSignature);
  const messageHash = bytesToHex(hashMessage(message));

  const signature = signMessageHashRsv({
    messageHash,
    privateKey: TEST_PRIVATE_KEY,
  });

  return {
    ...metadataWithoutSignature,
    signature,
  };
}

describe(verifyMetadataSignature, () => {
  it("should verify valid signature and return recovered address on mainnet by default", () => {
    const signedMetadata = createSignedPostMetadata();

    const result = verifyMetadataSignature(signedMetadata);

    expect(result.isOk()).toBe(true);

    const value = result.unwrap();

    expect(value).toStrictEqual<VerifyMetadataSignatureResult>({
      recoveredAddress: EXPECTED_MAINNET_ADDRESS,
      publicKey: TEST_PUBLIC_KEY,
      signature: signedMetadata.signature!,
    });
  });

  it("should recover testnet address when testnet network option is passed", () => {
    const signedMetadata = createSignedPostMetadata();

    const result = verifyMetadataSignature(signedMetadata, {
      network: "testnet",
    });

    expect(result.isOk()).toBe(true);

    const value = result.unwrap();

    expect(value.recoveredAddress).toBe(EXPECTED_TESTNET_ADDRESS);
  });

  it("should recover testnet address when devnet network option is passed", () => {
    const signedMetadata = createSignedPostMetadata();

    const result = verifyMetadataSignature(signedMetadata, {
      network: "devnet",
    });

    expect(result.isOk()).toBe(true);

    const value = result.unwrap();

    expect(value.recoveredAddress).toBe(EXPECTED_TESTNET_ADDRESS);
  });

  it("should recover testnet address when mocknet network option is passed", () => {
    const signedMetadata = createSignedPostMetadata();

    const result = verifyMetadataSignature(signedMetadata, {
      network: "mocknet",
    });

    expect(result.isOk()).toBe(true);

    const value = result.unwrap();

    expect(value.recoveredAddress).toBe(EXPECTED_TESTNET_ADDRESS);
  });

  it("should return InvalidSignatureError when signature is missing", () => {
    const unsignedMetadata = {
      $schema: PostMetadataSchemaId.LATEST,
      content: {
        id: "post-test-123",
        title: "Hello World",
        content: "# Content here",
      },
    };

    const result = verifyMetadataSignature(unsignedMetadata);

    expect(result.isOk()).toBe(false);

    const err = unwrapErr(result);
    expect(err).toBeInstanceOf(InvalidSignatureError);
    expect(InvalidSignatureError.is(err)).toBe(true);
    expect(err._tag).toBe("InvalidSignatureError");
    expect(err.message).toBe("Invalid signature: Signature is required");
  });

  it("should recover a different address when content is tampered", () => {
    const signedMetadata = createSignedPostMetadata();

    const tamperedMetadata: PostMetadata = {
      ...signedMetadata,
      content: {
        ...signedMetadata.content,
        title: "Tampered Title",
      },
    };

    const result = verifyMetadataSignature(tamperedMetadata);

    expect(result.isOk()).toBe(true);

    const value = result.unwrap();

    expect(value.recoveredAddress).not.toBe(EXPECTED_MAINNET_ADDRESS);
  });

  it("should return InvalidSignatureError when signature is malformed and preserve cause", () => {
    const malformedMetadata = {
      $schema: PostMetadataSchemaId.LATEST,
      content: {
        id: "post-test-123",
        title: "Hello World",
        content: "# Content here",
      },
      signature: "not-a-valid-hex-signature",
    };

    const result = verifyMetadataSignature(malformedMetadata);

    expect(result.isOk()).toBe(false);

    const err = unwrapErr(result);
    expect(err).toBeInstanceOf(InvalidSignatureError);
    expect(err.error).toContain(
      "Invalid signature: Failed to recover signature:",
    );
    expect(err.cause).toBeDefined();
  });

  it("should verify valid signature regardless of object key order", () => {
    const signedMetadata = createSignedPostMetadata({
      attributes: { b: 2, a: "first" },
      tags: ["web3"],
    });

    const reorderedMetadata = {
      signature: signedMetadata.signature,
      content: {
        tags: signedMetadata.content.tags,
        attributes: { a: "first", b: 2 },
        title: signedMetadata.content.title,
        excerpt: signedMetadata.content.excerpt,
        content: signedMetadata.content.content,
        author: signedMetadata.content.author,
        id: signedMetadata.content.id,
      },
      $schema: signedMetadata.$schema,
    };

    const result = verifyMetadataSignature(reorderedMetadata);

    expect(result.isOk()).toBe(true);
    expect(result.unwrap().recoveredAddress).toBe(EXPECTED_MAINNET_ADDRESS);
  });

  it("should return InvalidSignatureError when content cannot be canonicalized", () => {
    const signedMetadata = createSignedPostMetadata();
    const invalidMetadata = {
      ...signedMetadata,
      content: {
        ...signedMetadata.content,
        attributes: { invalid: Number.NaN },
      },
    };

    const result = verifyMetadataSignature(invalidMetadata);

    expect(result.isOk()).toBe(false);
    expect(unwrapErr(result)).toBeInstanceOf(InvalidSignatureError);
  });

  it("should support exhaustive pattern matching with better-result matchError", () => {
    const unsignedMetadata = {
      content: { id: "test" },
    };

    const result = verifyMetadataSignature(unsignedMetadata);

    const err = unwrapErr(result);

    const formatted = matchError(err, {
      InvalidSignatureError: (e) => `Handled: ${e.message}`,
    });

    expect(formatted).toBe("Handled: Invalid signature: Signature is required");
  });
});

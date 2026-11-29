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
import { PostMetadataSchemaId } from "./config.js";
import { InvalidSignatureError } from "./errors.js";
import { serializeMetadataForSigning } from "./serialize-metadata.js";
import { verifyMetadataSignature } from "./verify-metadata-signature.js";

// Consistent test private key (valid 32-byte hex + compressed byte)
const TEST_PRIVATE_KEY =
  "7287ba251d44a4d3fd9276c88ce3476c5aa9c784807a54ec29d5fa0605340d0f01";

const TEST_PUBLIC_KEY = String(privateKeyToPublic(TEST_PRIVATE_KEY));

const MAINNET_ADDRESS = publicKeyToAddress(TEST_PUBLIC_KEY, "mainnet");

const TESTNET_ADDRESS = publicKeyToAddress(TEST_PUBLIC_KEY, "testnet");

const OTHER_MAINNET_ADDRESS = publicKeyToAddress(
  String(
    privateKeyToPublic(
      "b244296d5907de9864c0b0d51f98a13c52890be0404e83f273144cd5b9960eed01",
    ),
  ),
  "mainnet",
);

function unwrapErr<T, E>(result: Result<T, E>): E {
  if (result.isErr()) {
    return result.error;
  }

  throw new Error("Expected an error result");
}

const sign = (message: string) =>
  signMessageHashRsv({
    messageHash: bytesToHex(hashMessage(message)),
    privateKey: TEST_PRIVATE_KEY,
  });

function createSignedPostMetadata(
  contentOverrides?: Partial<PostMetadata["content"]>,
): PostMetadata {
  const metadataWithoutSignature = {
    $schema: PostMetadataSchemaId.LATEST,
    content: {
      id: "post-test-123",
      author: MAINNET_ADDRESS,
      title: "Hello World",
      content: "# Content here",
      excerpt: "Content here",
      ...contentOverrides,
    },
  };

  return {
    ...metadataWithoutSignature,
    signature: sign(serializeMetadataForSigning(metadataWithoutSignature)),
  };
}

const errorOf = (...args: Parameters<typeof verifyMetadataSignature>): string =>
  unwrapErr(verifyMetadataSignature(...args)).error;

describe(verifyMetadataSignature, () => {
  it("verifies a mainnet author's signature", () => {
    const signedMetadata = createSignedPostMetadata();

    expect(
      verifyMetadataSignature(signedMetadata).unwrap(),
    ).toStrictEqual<VerifyMetadataSignatureResult>({
      recoveredAddress: MAINNET_ADDRESS,
      publicKey: TEST_PUBLIC_KEY,
      signature: signedMetadata.signature!,
    });
  });

  it("infers testnet from a testnet author", () => {
    const signedMetadata = createSignedPostMetadata({
      author: TESTNET_ADDRESS,
    });

    expect(
      verifyMetadataSignature(signedMetadata).unwrap().recoveredAddress,
    ).toBe(TESTNET_ADDRESS);
  });

  it.each(["testnet", "devnet", "mocknet"] as const)(
    "accepts a testnet author with the %s network",
    (network) => {
      const signedMetadata = createSignedPostMetadata({
        author: TESTNET_ADDRESS,
      });

      expect(verifyMetadataSignature(signedMetadata, { network }).isOk()).toBe(
        true,
      );
    },
  );

  it("doesn't depend on key order or extra top-level properties", () => {
    const { content, signature, $schema } = createSignedPostMetadata();

    const reordered = {
      extra: "ignored",
      signature,
      content: {
        excerpt: content.excerpt,
        content: content.content,
        title: content.title,
        author: content.author,
        id: content.id,
      },
      $schema,
    };

    expect(verifyMetadataSignature(reordered).isOk()).toBe(true);
  });

  it("rejects a post whose content was changed after signing", () => {
    const signedMetadata = createSignedPostMetadata();

    expect(
      errorOf({
        ...signedMetadata,
        content: { ...signedMetadata.content, title: "Tampered Title" },
      }),
    ).toBe("Invalid signature: The post was not signed by its author");
  });

  it("rejects a post signed by another wallet than its author", () => {
    const signedMetadata = createSignedPostMetadata({
      author: OTHER_MAINNET_ADDRESS,
    });

    expect(errorOf(signedMetadata)).toBe(
      "Invalid signature: The post was not signed by its author",
    );
  });

  it.each([
    ["mainnet", TESTNET_ADDRESS, "testnet", "mainnet"],
    ["testnet", MAINNET_ADDRESS, "mainnet", "testnet"],
    ["devnet", MAINNET_ADDRESS, "mainnet", "testnet"],
  ] as const)(
    "rejects the %s network for a %s author",
    (network, author, authorNetwork, expected) => {
      const signedMetadata = createSignedPostMetadata({ author });

      expect(errorOf(signedMetadata, { network })).toBe(
        `Invalid signature: The author has a ${authorNetwork} address, expected a ${expected} address`,
      );
    },
  );

  it("rejects an author that is not a Stacks address", () => {
    const signedMetadata = createSignedPostMetadata({
      author: "not-an-address",
    });

    expect(errorOf(signedMetadata)).toBe(
      "Invalid signature: The author is not a Stacks address",
    );
  });

  it("returns InvalidSignatureError when signature is missing", () => {
    const { signature: _, ...unsignedMetadata } = createSignedPostMetadata();

    const err = unwrapErr(verifyMetadataSignature(unsignedMetadata));

    expect(err).toBeInstanceOf(InvalidSignatureError);
    expect(InvalidSignatureError.is(err)).toBe(true);
    expect(err._tag).toBe("InvalidSignatureError");
    expect(err.message).toBe("Invalid signature: Signature is required");
  });

  it("returns InvalidSignatureError when signature is malformed and preserve cause", () => {
    const err = unwrapErr(
      verifyMetadataSignature({
        ...createSignedPostMetadata(),
        signature: "not-a-valid-hex-signature",
      }),
    );

    expect(err).toBeInstanceOf(InvalidSignatureError);
    expect(err.error).toContain(
      "Invalid signature: Failed to recover signature:",
    );
    expect(err.cause).toBeDefined();
  });

  it("supports exhaustive pattern matching with better-result matchError", () => {
    const { signature: _, ...unsignedMetadata } = createSignedPostMetadata();

    const formatted = matchError(
      unwrapErr(verifyMetadataSignature(unsignedMetadata)),
      {
        InvalidSignatureError: (e) => `Handled: ${e.message}`,
      },
    );

    expect(formatted).toBe("Handled: Invalid signature: Signature is required");
  });
});

describe(serializeMetadataForSigning, () => {
  it("sorts keys at every depth, integer-like ones included", () => {
    expect(
      serializeMetadataForSigning({
        $schema: "s",
        content: { b: 1, a: { "10": true, "2": false, z: [{ y: 1, x: 2 }] } },
      }),
    ).toBe(
      '{"$schema":"s","content":{"a":{"10":true,"2":false,"z":[{"x":2,"y":1}]},"b":1}}',
    );
  });

  it("leaves out other top-level properties and undefined values", () => {
    const metadata = {
      $schema: "s",
      content: { a: undefined, b: "x" },
      signature: "ignored",
    };

    expect(serializeMetadataForSigning(metadata)).toBe(
      '{"$schema":"s","content":{"b":"x"}}',
    );
  });
});

import type { Result } from "better-result";
import { bytesToHex } from "@stacks/common";
import { hashMessage } from "@stacks/encryption";
import { ChainId } from "@stacks/network";
import {
  Cl,
  privateKeyToPublic,
  publicKeyToAddress,
  signMessageHashRsv,
  signStructuredData,
} from "@stacks/transactions";
import { matchError } from "better-result";
import { describe, expect, it } from "vite-plus/test";
import type { PostMetadata } from "./post.js";
import type { VerifyMetadataSignatureResult } from "./verify-metadata-signature.js";
import { serializeMetadataForSigning } from "./canonicalize.js";
import { PostMetadataSchemaId } from "./config.js";
import { InvalidSignatureError } from "./errors.js";
import {
  createPostSigningData,
  POST_SIGNING_DOMAIN_NAME,
  POST_SIGNING_DOMAIN_VERSION,
} from "./signing.js";
import { verifyMetadataSignature } from "./verify-metadata-signature.js";

// Consistent test private key (valid 32-byte hex + compressed byte)
const TEST_PRIVATE_KEY =
  "7287ba251d44a4d3fd9276c88ce3476c5aa9c784807a54ec29d5fa0605340d0f01";

const OTHER_PRIVATE_KEY =
  "edf9aee84d9b7abc145504dde6726c64f369d37ee34ded868fabd876c26570bc01";

const TEST_PUBLIC_KEY = String(privateKeyToPublic(TEST_PRIVATE_KEY));

const EXPECTED_MAINNET_ADDRESS = publicKeyToAddress(TEST_PUBLIC_KEY, "mainnet");

const EXPECTED_TESTNET_ADDRESS = publicKeyToAddress(TEST_PUBLIC_KEY, "testnet");

const OTHER_MAINNET_ADDRESS = publicKeyToAddress(
  String(privateKeyToPublic(OTHER_PRIVATE_KEY)),
  "mainnet",
);

function unwrapErr<T, E>(result: Result<T, E>): E {
  if (result.isErr()) {
    return result.error;
  }

  throw new Error("Expected an error result");
}

function createSignedPostMetadata(
  contentOverrides?: Partial<PostMetadata["content"]>,
  privateKey: string = TEST_PRIVATE_KEY,
): PostMetadata {
  const metadataWithoutSignature = {
    $schema: PostMetadataSchemaId.LATEST,
    content: {
      id: "post-test-123",
      author: EXPECTED_MAINNET_ADDRESS,
      title: "Hello World",
      body: "# Content here",
      ...contentOverrides,
    },
  };

  const { domain, message } = createPostSigningData(metadataWithoutSignature);

  const signature = signStructuredData({
    domain,
    message,
    privateKey,
  });

  return {
    ...metadataWithoutSignature,
    signature,
  };
}

describe(verifyMetadataSignature, () => {
  it("verifies pinned v1.0.0 SIP-018 protocol test vectors (mainnet and testnet)", () => {
    // Frozen signatures generated from TEST_PRIVATE_KEY over the v1.0.0
    // SIP-018 format: domain { name: "Sigle", version: "1", chain-id } and
    // message { action: "publish-post", id, hash: sha256(JCS({ $schema, content })) }.
    // Do not regenerate these values unless intentionally breaking Arweave
    // post compatibility.
    const mainnetVector = {
      $schema: "https://json-schemas.sigle.io/posts/1.0.0.json",
      content: {
        id: "post-test-123",
        author: "SP2PT21HM9BNTN8JNQ5CV5YKDGXDSMPPS8JF7TC39",
        title: "Hello World",
        body: "# Content here",
      },
      signature:
        "00a51fb8c3e2380749bf99fc815d985e6f9c3ffa9fece745ee429742f425781c511fb9d77880f5b4ab67c1f91e27bba9798998655e31f3bfff9f24253752471b01",
    };

    const mainnetResult = verifyMetadataSignature(mainnetVector, {
      network: "mainnet",
    });

    expect(mainnetResult.isOk()).toBe(true);
    expect(mainnetResult.unwrap()).toStrictEqual<VerifyMetadataSignatureResult>(
      {
        recoveredAddress: "SP2PT21HM9BNTN8JNQ5CV5YKDGXDSMPPS8JF7TC39",
        publicKey: TEST_PUBLIC_KEY,
        signature: mainnetVector.signature,
      },
    );
    expect(
      signStructuredData({
        ...createPostSigningData(mainnetVector),
        privateKey: TEST_PRIVATE_KEY,
      }),
    ).toBe(mainnetVector.signature);

    const testnetVector = {
      $schema: "https://json-schemas.sigle.io/posts/1.0.0.json",
      content: {
        id: "post-test-123",
        author: "ST2PT21HM9BNTN8JNQ5CV5YKDGXDSMPPS8J9VSX0W",
        title: "Hello World",
        body: "# Content here",
      },
      signature:
        "96fdc34266c67be2099b9dd9e32be37835d967c3b4587e024006c660c2d05d2a082c37a72e53f21d3cca90a4f1566f4f04f83c1331a3334dc62b1ab854f8528a01",
    };

    const testnetResult = verifyMetadataSignature(testnetVector, {
      network: "testnet",
    });

    expect(testnetResult.isOk()).toBe(true);
    expect(testnetResult.unwrap()).toStrictEqual<VerifyMetadataSignatureResult>(
      {
        recoveredAddress: "ST2PT21HM9BNTN8JNQ5CV5YKDGXDSMPPS8J9VSX0W",
        publicKey: TEST_PUBLIC_KEY,
        signature: testnetVector.signature,
      },
    );
    expect(
      signStructuredData({
        ...createPostSigningData(testnetVector),
        privateKey: TEST_PRIVATE_KEY,
      }),
    ).toBe(testnetVector.signature);
  });

  it("should verify valid mainnet signature by inferring network from author", () => {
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

  it("should verify valid testnet signature by inferring network from author", () => {
    const signedMetadata = createSignedPostMetadata({
      author: EXPECTED_TESTNET_ADDRESS,
    });

    const result = verifyMetadataSignature(signedMetadata);

    expect(result.isOk()).toBe(true);
    expect(result.unwrap().recoveredAddress).toBe(EXPECTED_TESTNET_ADDRESS);
  });

  it.each(["testnet", "devnet", "mocknet"] as const)(
    "should verify testnet author signature when %s network option is passed",
    (network) => {
      const signedMetadata = createSignedPostMetadata({
        author: EXPECTED_TESTNET_ADDRESS,
      });

      const result = verifyMetadataSignature(signedMetadata, { network });

      expect(result.isOk()).toBe(true);
      expect(result.unwrap().recoveredAddress).toBe(EXPECTED_TESTNET_ADDRESS);
    },
  );

  it("should reject mainnet author when testnet network option is expected", () => {
    const signedMetadata = createSignedPostMetadata({
      author: EXPECTED_MAINNET_ADDRESS,
    });

    const result = verifyMetadataSignature(signedMetadata, {
      network: "testnet",
    });

    expect(result.isOk()).toBe(false);
    expect(unwrapErr(result).message).toContain(
      "Author address network (mainnet) does not match expected network (testnet)",
    );
  });

  it("should reject testnet author when mainnet network option is expected", () => {
    const signedMetadata = createSignedPostMetadata({
      author: EXPECTED_TESTNET_ADDRESS,
    });

    const result = verifyMetadataSignature(signedMetadata, {
      network: "mainnet",
    });

    expect(result.isOk()).toBe(false);
    expect(unwrapErr(result).message).toContain(
      "Author address network (testnet) does not match expected network (mainnet)",
    );
  });

  it("should return InvalidSignatureError when signature is missing", () => {
    const unsignedMetadata = {
      $schema: PostMetadataSchemaId.LATEST,
      content: {
        id: "post-test-123",
        author: EXPECTED_MAINNET_ADDRESS,
        title: "Hello World",
        body: "# Content here",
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

  it("should return InvalidSignatureError when $schema is empty", () => {
    const signedMetadata = createSignedPostMetadata();

    const result = verifyMetadataSignature({
      ...signedMetadata,
      $schema: "",
    });

    expect(result.isOk()).toBe(false);
    expect(unwrapErr(result).message).toBe(
      "Invalid signature: Metadata $schema is required",
    );
  });

  it("should return InvalidSignatureError when id is empty", () => {
    const signedMetadata = createSignedPostMetadata();

    const missingId = verifyMetadataSignature({
      ...signedMetadata,
      content: { ...signedMetadata.content, id: "" },
    });

    expect(missingId.isOk()).toBe(false);
    expect(unwrapErr(missingId).message).toBe(
      "Invalid signature: Metadata id is required",
    );
  });

  it("should return InvalidSignatureError when author is missing or invalid", () => {
    const signedMetadata = createSignedPostMetadata();

    const missingAuthor = verifyMetadataSignature({
      ...signedMetadata,
      content: { ...signedMetadata.content, author: "" },
    });

    expect(missingAuthor.isOk()).toBe(false);
    expect(unwrapErr(missingAuthor).message).toBe(
      "Invalid signature: Metadata author is required",
    );

    const invalidAuthor = verifyMetadataSignature({
      ...signedMetadata,
      content: { ...signedMetadata.content, author: "not-a-stacks-address" },
    });

    expect(invalidAuthor.isOk()).toBe(false);
    expect(unwrapErr(invalidAuthor).message).toBe(
      "Invalid signature: Metadata author is not a valid Stacks address",
    );
  });

  it("should return InvalidSignatureError when content is tampered", () => {
    const signedMetadata = createSignedPostMetadata();

    const tamperedTitle = verifyMetadataSignature({
      ...signedMetadata,
      content: {
        ...signedMetadata.content,
        title: "Tampered Title",
      },
    });

    expect(tamperedTitle.isOk()).toBe(false);
    expect(unwrapErr(tamperedTitle)).toBeInstanceOf(InvalidSignatureError);
    expect(unwrapErr(tamperedTitle).message).toBe(
      "Invalid signature: Recovered address does not match metadata author",
    );

    const tamperedBody = verifyMetadataSignature({
      ...signedMetadata,
      content: {
        ...signedMetadata.content,
        body: "# Tampered body",
      },
    });

    expect(tamperedBody.isOk()).toBe(false);
    expect(unwrapErr(tamperedBody).message).toBe(
      "Invalid signature: Recovered address does not match metadata author",
    );
  });

  it("should reject a plain stx_signMessage signature over canonical JSON", () => {
    const metadataWithoutSignature = {
      $schema: PostMetadataSchemaId.LATEST,
      content: {
        id: "post-test-123",
        author: EXPECTED_MAINNET_ADDRESS,
        title: "Hello World",
        body: "# Content here",
      },
    };

    const plainSignature = signMessageHashRsv({
      messageHash: bytesToHex(
        hashMessage(serializeMetadataForSigning(metadataWithoutSignature)),
      ),
      privateKey: TEST_PRIVATE_KEY,
    });

    const result = verifyMetadataSignature({
      ...metadataWithoutSignature,
      signature: plainSignature,
    });

    expect(result.isOk()).toBe(false);
    expect(unwrapErr(result).message).toBe(
      "Invalid signature: Recovered address does not match metadata author",
    );
  });

  it("should reject a SIP-018 signature signed for a different domain or chain-id", () => {
    const metadataWithoutSignature = {
      $schema: PostMetadataSchemaId.LATEST,
      content: {
        id: "post-test-123",
        author: EXPECTED_MAINNET_ADDRESS,
        title: "Hello World",
        body: "# Content here",
      },
    };

    const { message } = createPostSigningData(metadataWithoutSignature);

    const wrongDomainSignature = signStructuredData({
      domain: Cl.tuple({
        name: Cl.stringAscii("OtherApp"),
        version: Cl.stringAscii(POST_SIGNING_DOMAIN_VERSION),
        "chain-id": Cl.uint(ChainId.Mainnet),
      }),
      message,
      privateKey: TEST_PRIVATE_KEY,
    });

    const wrongDomainResult = verifyMetadataSignature({
      ...metadataWithoutSignature,
      signature: wrongDomainSignature,
    });

    expect(wrongDomainResult.isOk()).toBe(false);
    expect(unwrapErr(wrongDomainResult).message).toBe(
      "Invalid signature: Recovered address does not match metadata author",
    );

    const wrongChainSignature = signStructuredData({
      domain: Cl.tuple({
        name: Cl.stringAscii(POST_SIGNING_DOMAIN_NAME),
        version: Cl.stringAscii(POST_SIGNING_DOMAIN_VERSION),
        "chain-id": Cl.uint(ChainId.Testnet),
      }),
      message,
      privateKey: TEST_PRIVATE_KEY,
    });

    const wrongChainResult = verifyMetadataSignature({
      ...metadataWithoutSignature,
      signature: wrongChainSignature,
    });

    expect(wrongChainResult.isOk()).toBe(false);
    expect(unwrapErr(wrongChainResult).message).toBe(
      "Invalid signature: Recovered address does not match metadata author",
    );
  });

  it("should return InvalidSignatureError when signed by a different wallet than content.author", () => {
    const forgedMetadata = createSignedPostMetadata(
      { author: OTHER_MAINNET_ADDRESS },
      TEST_PRIVATE_KEY,
    );

    const result = verifyMetadataSignature(forgedMetadata);

    expect(result.isOk()).toBe(false);
    expect(unwrapErr(result).message).toBe(
      "Invalid signature: Recovered address does not match metadata author",
    );
  });

  it("should return InvalidSignatureError when signature is malformed and preserve cause", () => {
    const malformedMetadata = {
      $schema: PostMetadataSchemaId.LATEST,
      content: {
        id: "post-test-123",
        author: EXPECTED_MAINNET_ADDRESS,
        title: "Hello World",
        body: "# Content here",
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

  it("should verify valid signature regardless of object key order or extra top-level properties", () => {
    const signedMetadata = createSignedPostMetadata({
      attributes: { b: 2, a: "first" },
      tags: ["web3"],
    });

    const reorderedMetadata = {
      extra: "ignored",
      signature: signedMetadata.signature,
      content: {
        tags: signedMetadata.content.tags,
        attributes: { a: "first", b: 2 },
        title: signedMetadata.content.title,
        body: signedMetadata.content.body,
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

  it("should accept inline object literals with full content fields", () => {
    const signedMetadata = createSignedPostMetadata();

    const result = verifyMetadataSignature({
      $schema: signedMetadata.$schema,
      content: {
        id: signedMetadata.content.id,
        author: signedMetadata.content.author,
        title: signedMetadata.content.title,
        body: signedMetadata.content.body,
      },
      signature: signedMetadata.signature,
    });

    expect(result.isOk()).toBe(true);
    expect(result.unwrap().recoveredAddress).toBe(EXPECTED_MAINNET_ADDRESS);
  });

  it("should support exhaustive pattern matching with better-result matchError", () => {
    const unsignedMetadata = {
      $schema: PostMetadataSchemaId.LATEST,
      content: {
        id: "test",
        author: EXPECTED_MAINNET_ADDRESS,
        title: "Hello",
      },
    };

    const result = verifyMetadataSignature(unsignedMetadata);

    const err = unwrapErr(result);

    const formatted = matchError(err, {
      InvalidSignatureError: (e) => `Handled: ${e.message}`,
    });

    expect(formatted).toBe("Handled: Invalid signature: Signature is required");
  });
});

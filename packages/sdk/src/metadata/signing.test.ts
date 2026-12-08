import { utf8ToBytes } from "@stacks/common";
import { hashSha256Sync } from "@stacks/encryption";
import { ChainId } from "@stacks/network";
import { Cl } from "@stacks/transactions";
import { describe, expect, it } from "vite-plus/test";
import { serializeMetadataForSigning } from "./canonicalize.js";
import { PostMetadataSchemaId } from "./config.js";
import {
  createPostSigningData,
  POST_SIGNING_ACTION,
  POST_SIGNING_DOMAIN_NAME,
  POST_SIGNING_DOMAIN_VERSION,
} from "./signing.js";

const MAINNET_AUTHOR = "SP2PT21HM9BNTN8JNQ5CV5YKDGXDSMPPS8JF7TC39";
const TESTNET_AUTHOR = "ST2PT21HM9BNTN8JNQ5CV5YKDGXDSMPPS8J9VSX0W";

describe(createPostSigningData, () => {
  it("builds the minimal SIP-018 domain and message tuples for mainnet", () => {
    const metadata = {
      $schema: PostMetadataSchemaId.LATEST,
      content: {
        id: "post-123",
        author: MAINNET_AUTHOR,
        title: "Hello 🚀 World",
        body: "# Content here",
      },
    };

    const { domain, message, contentHash } = createPostSigningData(metadata);

    const expectedHash = hashSha256Sync(
      utf8ToBytes(serializeMetadataForSigning(metadata)),
    );

    expect(contentHash).toStrictEqual(expectedHash);
    expect(domain).toStrictEqual(
      Cl.tuple({
        name: Cl.stringAscii(POST_SIGNING_DOMAIN_NAME),
        version: Cl.stringAscii(POST_SIGNING_DOMAIN_VERSION),
        "chain-id": Cl.uint(ChainId.Mainnet),
      }),
    );
    expect(message).toStrictEqual(
      Cl.tuple({
        action: Cl.stringAscii(POST_SIGNING_ACTION),
        id: Cl.stringAscii("post-123"),
        title: Cl.stringUtf8("Hello 🚀 World"),
        hash: Cl.buffer(expectedHash),
      }),
    );
  });

  it.each(["testnet", "devnet", "mocknet"] as const)(
    "uses the testnet chain-id for %s network",
    (network) => {
      const metadata = {
        $schema: PostMetadataSchemaId.LATEST,
        content: {
          id: "post-123",
          author: TESTNET_AUTHOR,
          title: "Hello Testnet",
          body: "# Content",
        },
      };

      const { domain } = createPostSigningData(metadata, { network });

      expect(domain).toStrictEqual(
        Cl.tuple({
          name: Cl.stringAscii(POST_SIGNING_DOMAIN_NAME),
          version: Cl.stringAscii(POST_SIGNING_DOMAIN_VERSION),
          "chain-id": Cl.uint(ChainId.Testnet),
        }),
      );
    },
  );

  it("produces identical hashes regardless of object key order or extra top-level properties", () => {
    const base = {
      $schema: PostMetadataSchemaId.LATEST,
      content: {
        id: "post-123",
        author: MAINNET_AUTHOR,
        title: "Hello",
        body: "Body",
        attributes: { b: 2, a: "first" },
      },
    };

    const reordered = {
      signature: "0".repeat(130),
      extra: "ignored",
      content: {
        attributes: { a: "first", b: 2 },
        body: "Body",
        title: "Hello",
        author: MAINNET_AUTHOR,
        id: "post-123",
      },
      $schema: PostMetadataSchemaId.LATEST,
    };

    expect(createPostSigningData(reordered)).toStrictEqual(
      createPostSigningData(base),
    );
  });

  it("throws when the author network does not match the expected network", () => {
    const metadata = {
      $schema: PostMetadataSchemaId.LATEST,
      content: {
        id: "post-123",
        author: MAINNET_AUTHOR,
        title: "Hello",
        body: "Body",
      },
    };

    expect(() =>
      createPostSigningData(metadata, { network: "testnet" }),
    ).toThrow(
      "Author address network (mainnet) does not match expected network (testnet)",
    );
  });

  it("throws when required fields are missing or author is invalid", () => {
    expect(() =>
      createPostSigningData({
        $schema: "",
        content: { id: "post-1", author: MAINNET_AUTHOR, title: "Title" },
      }),
    ).toThrow("Metadata $schema is required");

    expect(() =>
      createPostSigningData({
        $schema: PostMetadataSchemaId.LATEST,
        content: { id: "", author: MAINNET_AUTHOR, title: "Title" },
      }),
    ).toThrow("Metadata id is required");

    expect(() =>
      createPostSigningData({
        $schema: PostMetadataSchemaId.LATEST,
        content: { id: "post-1", author: "", title: "Title" },
      }),
    ).toThrow("Metadata author is required");

    expect(() =>
      createPostSigningData({
        $schema: PostMetadataSchemaId.LATEST,
        content: { id: "post-1", author: MAINNET_AUTHOR, title: "" },
      }),
    ).toThrow("Metadata title is required");

    expect(() =>
      createPostSigningData({
        $schema: PostMetadataSchemaId.LATEST,
        content: { id: "post-1", author: "not-a-stacks-address", title: "Hi" },
      }),
    ).toThrow("Metadata author is not a valid Stacks address");
  });
});

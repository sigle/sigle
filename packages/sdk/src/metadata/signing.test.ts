import { bytesToHex, hexToBytes } from "@stacks/common";
import { hashSha256Sync } from "@stacks/encryption";
import {
  Cl,
  encodeStructuredDataBytes,
  serializeCVBytes,
} from "@stacks/transactions";
import { describe, expect, it } from "vite-plus/test";
import { PostMetadataSchemaId } from "./config.js";
import { createPostSigningData } from "./signing.js";

const MAINNET_AUTHOR = "SP2PT21HM9BNTN8JNQ5CV5YKDGXDSMPPS8JF7TC39";
const TESTNET_AUTHOR = "ST2PT21HM9BNTN8JNQ5CV5YKDGXDSMPPS8J9VSX0W";

describe(createPostSigningData, () => {
  it("pins the v1.0.0 SIP-018 protocol encoding for mainnet and testnet", () => {
    const mainnetMetadata = {
      $schema: "https://json-schemas.sigle.io/posts/1.0.0.json",
      content: {
        id: "post-test-123",
        author: MAINNET_AUTHOR,
        title: "Hello World",
        body: "# Content here",
      },
    };

    const mainnet = createPostSigningData(mainnetMetadata);

    expect(bytesToHex(mainnet.contentHash)).toBe(
      "58458b9a2b4c1108c71651fcd95c8374846b5b8cf26cddfa24e9dfe327ebb2af",
    );
    expect(mainnet.domain).toStrictEqual(
      Cl.tuple({
        name: Cl.stringAscii("Sigle"),
        version: Cl.stringAscii("1"),
        "chain-id": Cl.uint(1),
      }),
    );
    expect(mainnet.message).toStrictEqual(
      Cl.tuple({
        action: Cl.stringAscii("publish-post"),
        id: Cl.stringAscii("post-test-123"),
        hash: Cl.buffer(
          hexToBytes(
            "58458b9a2b4c1108c71651fcd95c8374846b5b8cf26cddfa24e9dfe327ebb2af",
          ),
        ),
      }),
    );
    expect(bytesToHex(serializeCVBytes(mainnet.domain))).toBe(
      "0c0000000308636861696e2d69640100000000000000000000000000000001046e616d650d000000055369676c650776657273696f6e0d0000000131",
    );
    expect(bytesToHex(serializeCVBytes(mainnet.message))).toBe(
      "0c0000000306616374696f6e0d0000000c7075626c6973682d706f73740468617368020000002058458b9a2b4c1108c71651fcd95c8374846b5b8cf26cddfa24e9dfe327ebb2af0269640d0000000d706f73742d746573742d313233",
    );
    expect(
      bytesToHex(
        hashSha256Sync(
          encodeStructuredDataBytes({
            domain: mainnet.domain,
            message: mainnet.message,
          }),
        ),
      ),
    ).toBe("1f1dd9a191396a3ec034dad905003762e09e9e5f9f19abc8df47e25795c1f3d6");

    const testnetMetadata = {
      $schema: "https://json-schemas.sigle.io/posts/1.0.0.json",
      content: {
        id: "post-test-123",
        author: TESTNET_AUTHOR,
        title: "Hello World",
        body: "# Content here",
      },
    };

    const testnet = createPostSigningData(testnetMetadata);

    expect(bytesToHex(testnet.contentHash)).toBe(
      "10995b13bdbe1c9acf891e515014bbc82e77f4fa1005f1a23507329cd11f3eac",
    );
    expect(bytesToHex(serializeCVBytes(testnet.domain))).toBe(
      "0c0000000308636861696e2d69640100000000000000000000000080000000046e616d650d000000055369676c650776657273696f6e0d0000000131",
    );
    expect(
      bytesToHex(
        hashSha256Sync(
          encodeStructuredDataBytes({
            domain: testnet.domain,
            message: testnet.message,
          }),
        ),
      ),
    ).toBe("0cbc8771d1b5e375bc622fd6615e0716e88b8488dcf5e325c2deb6159ab0b72b");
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
          name: Cl.stringAscii("Sigle"),
          version: Cl.stringAscii("1"),
          "chain-id": Cl.uint(2_147_483_648),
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
        content: { id: "post-1", author: MAINNET_AUTHOR },
      }),
    ).toThrow("Metadata $schema is required");

    expect(() =>
      createPostSigningData({
        $schema: PostMetadataSchemaId.LATEST,
        content: { id: "", author: MAINNET_AUTHOR },
      }),
    ).toThrow("Metadata id is required");

    expect(() =>
      createPostSigningData({
        $schema: PostMetadataSchemaId.LATEST,
        content: { id: "post-1", author: "" },
      }),
    ).toThrow("Metadata author is required");

    expect(() =>
      createPostSigningData({
        $schema: PostMetadataSchemaId.LATEST,
        content: { id: "post-1", author: "not-a-stacks-address" },
      }),
    ).toThrow("Metadata author is not a valid Stacks address");
  });
});

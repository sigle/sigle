import type { StacksNetworkName } from "@stacks/network";
import type { TupleCV } from "@stacks/transactions";
import { utf8ToBytes } from "@stacks/common";
import { hashSha256Sync } from "@stacks/encryption";
import { ChainId } from "@stacks/network";
import { Cl } from "@stacks/transactions";
import { serializeMetadataForSigning } from "./canonicalize.js";
import { StacksAddressSchema } from "./common.js";

/** SIP-018 domain `name` for Sigle post signatures. */
export const POST_SIGNING_DOMAIN_NAME = "Sigle" as const;

/** SIP-018 domain `version` for Sigle post signatures. */
export const POST_SIGNING_DOMAIN_VERSION = "1" as const;

/** SIP-018 message `action` for publishing a post revision. */
export const POST_SIGNING_ACTION = "publish-post" as const;

export interface SignablePostMetadata {
  $schema: string;
  content: {
    id: string;
    author: string;
    title: string;
  };
  signature?: string;
}

export interface CreatePostSigningDataOptions {
  /**
   * Optional expected Stacks network. When omitted, the network (and SIP-018
   * `chain-id`) is inferred from `metadata.content.author` (`SP`/`SM` →
   * mainnet / `1`, `ST`/`SN` → testnet / `2147483648`). When provided,
   * cross-network mismatches throw an error.
   */
  network?: StacksNetworkName;
}

export interface PostSigningData {
  /** SIP-018 domain tuple (`name`, `version`, `chain-id`). */
  domain: TupleCV;
  /** SIP-018 structured message tuple (`action`, `id`, `title`, `hash`). */
  message: TupleCV;
  /** 32-byte SHA-256 digest of the RFC 8785 (JCS) canonical `{ $schema, content }` JSON. */
  contentHash: Uint8Array;
}

export const networkForAuthorAddress = (
  author: string,
): "mainnet" | "testnet" | undefined => {
  if (!StacksAddressSchema.safeParse(author).success) {
    return undefined;
  }

  return author.startsWith("SP") || author.startsWith("SM")
    ? "mainnet"
    : "testnet";
};

/**
 * Builds the minimal hash-committed SIP-018 structured data payload (`domain`
 * and `message` Clarity tuples) for signing a post with a Stacks wallet via
 * `stx_signStructuredMessage`.
 *
 * The full `{ $schema, content }` payload is canonicalized with RFC 8785 (JCS)
 * and hashed with SHA-256 into the 32-byte `hash` buffer, keeping the wallet
 * payload small and human-readable while committing to every metadata field.
 */
export function createPostSigningData<T extends SignablePostMetadata>(
  metadata: T,
  options?: CreatePostSigningDataOptions,
): PostSigningData {
  const { $schema, content } = metadata;

  if (!$schema) {
    throw new Error("Metadata $schema is required");
  }

  if (!content.id) {
    throw new Error("Metadata id is required");
  }

  if (!content.author) {
    throw new Error("Metadata author is required");
  }

  if (!content.title) {
    throw new Error("Metadata title is required");
  }

  const authorNetwork = networkForAuthorAddress(content.author);

  if (!authorNetwork) {
    throw new Error("Metadata author is not a valid Stacks address");
  }

  if (options?.network !== undefined) {
    const expectedNetwork =
      options.network === "mainnet" ? "mainnet" : "testnet";

    if (expectedNetwork !== authorNetwork) {
      throw new Error(
        `Author address network (${authorNetwork}) does not match expected network (${expectedNetwork})`,
      );
    }
  }

  const chainId =
    authorNetwork === "mainnet" ? ChainId.Mainnet : ChainId.Testnet;

  const canonicalJson = serializeMetadataForSigning(metadata);
  const contentHash = hashSha256Sync(utf8ToBytes(canonicalJson));

  const domain = Cl.tuple({
    name: Cl.stringAscii(POST_SIGNING_DOMAIN_NAME),
    version: Cl.stringAscii(POST_SIGNING_DOMAIN_VERSION),
    "chain-id": Cl.uint(chainId),
  });

  const message = Cl.tuple({
    action: Cl.stringAscii(POST_SIGNING_ACTION),
    id: Cl.stringAscii(content.id),
    title: Cl.stringUtf8(content.title),
    hash: Cl.buffer(contentHash),
  });

  return {
    domain,
    message,
    contentHash,
  };
}

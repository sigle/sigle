import type { StacksNetworkName } from "@stacks/network";
import { bytesToHex } from "@stacks/common";
import { hashMessage, verifyMessageSignatureRsv } from "@stacks/encryption";
import {
  createMessageSignature,
  publicKeyFromSignatureRsv,
  publicKeyToAddress,
} from "@stacks/transactions";
import { Result } from "better-result";
import { InvalidSignatureError } from "./errors.js";
import { serializeMetadataForSigning } from "./serialize-metadata.js";

export interface VerifyMetadataSignatureOptions {
  /**
   * The network the post is expected on. Fails when the author's address is
   * from the other one, so a post signed for testnet can't be replayed on
   * mainnet. `devnet` and `mocknet` use testnet addresses.
   */
  network?: StacksNetworkName;
}

export interface VerifyMetadataSignatureResult {
  recoveredAddress: string;
  publicKey: string;
  signature: string;
}

export interface SignedMetadata {
  $schema: string;
  // Only its author is read: the rest is serialized as given, whatever it
  // holds, so readers can verify posts of any version of the format.
  // oxlint-disable-next-line quality/no-unsafe-dictionary-type
  content: { author: string } & Record<string, unknown>;
  signature?: string;
}

/** The network of a Stacks address, from its version prefix. */
const networkOfAddress = (address: string): "mainnet" | "testnet" | null => {
  const prefix = address.slice(0, 2);

  if (prefix === "SP" || prefix === "SM") {
    return "mainnet";
  }

  return prefix === "ST" || prefix === "SN" ? "testnet" : null;
};

const invalid = (error: string, cause?: unknown) =>
  Result.err(new InvalidSignatureError({ error, cause }));

/**
 * Checks that post metadata was signed by its author, `content.author`. The
 * signed message is `serializeMetadataForSigning(metadata)`, so key order and
 * extra top-level properties don't change the result.
 */
export function verifyMetadataSignature(
  metadata: SignedMetadata,
  options?: VerifyMetadataSignatureOptions,
): Result<VerifyMetadataSignatureResult, InvalidSignatureError> {
  const { signature } = metadata;
  const { author } = metadata.content;

  if (!signature) {
    return invalid("Invalid signature: Signature is required");
  }

  const network = networkOfAddress(author);

  if (network === null) {
    return invalid("Invalid signature: The author is not a Stacks address");
  }

  if (options?.network !== undefined) {
    const expected = options.network === "mainnet" ? "mainnet" : "testnet";

    if (network !== expected) {
      return invalid(
        `Invalid signature: The author has a ${network} address, expected a ${expected} address`,
      );
    }
  }

  try {
    const message = serializeMetadataForSigning(metadata);
    const messageHash = bytesToHex(hashMessage(message));

    const publicKey = publicKeyFromSignatureRsv(
      messageHash,
      createMessageSignature(signature).data,
    );

    const recoveredAddress = publicKeyToAddress(publicKey, network);

    if (!verifyMessageSignatureRsv({ signature, message, publicKey })) {
      return invalid("Invalid signature: Signature verification failed");
    }

    if (recoveredAddress !== author) {
      return invalid(
        "Invalid signature: The post was not signed by its author",
      );
    }

    return Result.ok({ recoveredAddress, publicKey, signature });
  } catch (error) {
    return invalid(
      `Invalid signature: Failed to recover signature: ${
        error instanceof Error ? error.message : error
      }`,
      error,
    );
  }
}

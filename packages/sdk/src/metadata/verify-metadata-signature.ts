import type { StacksNetworkName } from "@stacks/network";
import { bytesToHex } from "@stacks/common";
import { hashMessage, verifyMessageSignatureRsv } from "@stacks/encryption";
import {
  createMessageSignature,
  publicKeyFromSignatureRsv,
  publicKeyToAddress,
} from "@stacks/transactions";
import { Result } from "better-result";
import { serializeMetadataForSigning } from "./canonicalize.js";
import { StacksAddressSchema } from "./common.js";
import { InvalidSignatureError } from "./errors.js";

export interface VerifiableMetadata {
  $schema: string;
  content: {
    author: string;
  };
  signature?: string;
}

export interface VerifyMetadataSignatureOptions {
  /**
   * Optional expected Stacks network. When omitted, the network is inferred
   * from `metadata.content.author` (`SP`/`SM` → `mainnet`, `ST`/`SN` → `testnet`).
   * When provided, verification fails if `metadata.content.author` belongs to a
   * different network.
   */
  network?: StacksNetworkName;
}

export interface VerifyMetadataSignatureResult {
  recoveredAddress: string;
  publicKey: string;
  signature: string;
}

const networkForAuthorAddress = (
  author: string,
): "mainnet" | "testnet" | undefined => {
  if (!StacksAddressSchema.safeParse(author).success) {
    return undefined;
  }

  return author.startsWith("SP") || author.startsWith("SM")
    ? "mainnet"
    : "testnet";
};

export function verifyMetadataSignature(
  metadata: VerifiableMetadata,
  options?: VerifyMetadataSignatureOptions,
): Result<VerifyMetadataSignatureResult, InvalidSignatureError> {
  const { $schema, content, signature } = metadata;

  if (!signature) {
    return Result.err(
      new InvalidSignatureError({
        error: "Invalid signature: Signature is required",
      }),
    );
  }

  if (!$schema) {
    return Result.err(
      new InvalidSignatureError({
        error: "Invalid signature: Metadata $schema is required",
      }),
    );
  }

  const author = content.author;

  if (!author) {
    return Result.err(
      new InvalidSignatureError({
        error: "Invalid signature: Metadata author is required",
      }),
    );
  }

  const authorNetwork = networkForAuthorAddress(author);

  if (!authorNetwork) {
    return Result.err(
      new InvalidSignatureError({
        error:
          "Invalid signature: Metadata author is not a valid Stacks address",
      }),
    );
  }

  if (options?.network !== undefined) {
    const expectedNetwork =
      options.network === "mainnet" ? "mainnet" : "testnet";

    if (expectedNetwork !== authorNetwork) {
      return Result.err(
        new InvalidSignatureError({
          error: `Invalid signature: Author address network (${authorNetwork}) does not match expected network (${expectedNetwork})`,
        }),
      );
    }
  }

  const targetNetwork = options?.network ?? authorNetwork;

  try {
    const message = serializeMetadataForSigning(metadata);
    const messageHash = bytesToHex(hashMessage(message));
    const stacksSignature = createMessageSignature(signature);

    const publicKey = publicKeyFromSignatureRsv(
      messageHash,
      stacksSignature.data,
    );

    const recoveredAddress = publicKeyToAddress(publicKey, targetNetwork);

    const isSignatureValid = verifyMessageSignatureRsv({
      signature,
      message,
      publicKey,
    });

    if (!isSignatureValid) {
      return Result.err(
        new InvalidSignatureError({
          error: "Invalid signature: Signature verification failed",
        }),
      );
    }

    if (recoveredAddress !== author) {
      return Result.err(
        new InvalidSignatureError({
          error:
            "Invalid signature: Recovered address does not match metadata author",
        }),
      );
    }

    return Result.ok({ recoveredAddress, publicKey, signature });
  } catch (error) {
    return Result.err(
      new InvalidSignatureError({
        error: `Invalid signature: Failed to recover signature: ${
          error instanceof Error ? error.message : error
        }`,
        cause: error,
      }),
    );
  }
}

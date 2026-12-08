import type { StacksNetworkName } from "@stacks/network";
import { bytesToHex } from "@stacks/common";
import { hashSha256Sync, verifyMessageSignatureRsv } from "@stacks/encryption";
import {
  createMessageSignature,
  encodeStructuredDataBytes,
  publicKeyFromSignatureRsv,
  publicKeyToAddress,
} from "@stacks/transactions";
import { Result } from "better-result";
import type { SignablePostMetadata } from "./signing.js";
import { InvalidSignatureError } from "./errors.js";
import { createPostSigningData, networkForAuthorAddress } from "./signing.js";

export type VerifiableMetadata = SignablePostMetadata;

export interface VerifyMetadataSignatureOptions {
  /**
   * Optional expected Stacks network. When omitted, the address family is
   * inferred from `metadata.content.author` (`SP`/`SM` → `mainnet`, `ST`/`SN` →
   * `testnet`). When provided, verification enforces the matching address
   * family (`mainnet` vs `testnet`; `testnet`, `devnet`, and `mocknet` share
   * the testnet address family and are not distinguished).
   */
  network?: StacksNetworkName;
}

export interface VerifyMetadataSignatureResult {
  recoveredAddress: string;
  publicKey: string;
  signature: string;
}

export function verifyMetadataSignature<T extends VerifiableMetadata>(
  metadata: T,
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

  if (!content.id) {
    return Result.err(
      new InvalidSignatureError({
        error: "Invalid signature: Metadata id is required",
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

  if (!content.title) {
    return Result.err(
      new InvalidSignatureError({
        error: "Invalid signature: Metadata title is required",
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
    const { domain, message } = createPostSigningData(metadata, {
      network: targetNetwork,
    });
    const encoded = encodeStructuredDataBytes({ domain, message });
    const messageHashBytes = hashSha256Sync(encoded);
    const messageHash = bytesToHex(messageHashBytes);
    const stacksSignature = createMessageSignature(signature);

    const publicKey = publicKeyFromSignatureRsv(
      messageHash,
      stacksSignature.data,
    );

    const recoveredAddress = publicKeyToAddress(publicKey, targetNetwork);

    const isSignatureValid = verifyMessageSignatureRsv({
      signature,
      message: messageHashBytes,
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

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
import { InvalidSignatureError } from "./errors.js";

export interface VerifyMetadataSignatureOptions {
  network?: StacksNetworkName;
}

export interface VerifyMetadataSignatureResult {
  recoveredAddress: string;
  publicKey: string;
  signature: string;
}

export function verifyMetadataSignature(
  metadata: {
    signature?: string;
    content: unknown;
  },
  options?: VerifyMetadataSignatureOptions,
): Result<VerifyMetadataSignatureResult, InvalidSignatureError> {
  const { signature } = metadata;

  if (!signature) {
    return Result.err(
      new InvalidSignatureError({
        error: "Invalid signature: Signature is required",
      }),
    );
  }

  try {
    const message = serializeMetadataForSigning(metadata);
    const messageHash = bytesToHex(hashMessage(message));
    const stacksSignature = createMessageSignature(signature);

    const publicKey = publicKeyFromSignatureRsv(
      messageHash,
      stacksSignature.data,
    );

    const recoveredAddress = publicKeyToAddress(publicKey, options?.network);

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

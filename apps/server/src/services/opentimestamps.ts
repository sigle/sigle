import type {
  VerificationInvalid,
  VerificationResult,
  VerificationSuccess,
} from "@otskit/client";
import {
  DetachedTimestampFile,
  OpenTimestampsClient as OtsClient,
  StampError,
  Timestamp,
  UpgradeError,
  ValidationError,
} from "@otskit/client";
import { Context, Data, Effect, Layer } from "effect";

export class OtsStampError extends Data.TaggedError("OtsStampError")<{
  readonly message: string;
  readonly cause: unknown;
}> {}

export class OtsNotAnchoredError extends Data.TaggedError(
  "OtsNotAnchoredError",
)<{
  readonly message: string;
}> {}

export class OtsInvalidProofError extends Data.TaggedError(
  "OtsInvalidProofError",
)<{
  readonly message: string;
  readonly cause: unknown;
}> {}

export class OtsUpgradeError extends Data.TaggedError("OtsUpgradeError")<{
  readonly message: string;
  readonly cause: unknown;
}> {}

export type OtsUpgradeFailure =
  | OtsNotAnchoredError
  | OtsInvalidProofError
  | OtsUpgradeError;

/** A verified proof, pruned to the Bitcoin attestation it verified. */
export type VerifiedProof = VerificationSuccess & { readonly proof: Buffer };

export type ProofVerification =
  | VerifiedProof
  | Exclude<VerificationResult, VerificationSuccess>;

export interface OpenTimestampsOperations {
  /**
   * Submits a SHA-256 hash (64 hex chars) to the calendars and returns the
   * serialized pending `.ots` proof.
   */
  readonly stamp: (contentHash: string) => Effect.Effect<Buffer, OtsStampError>;
  /**
   * Queries the calendars embedded in the pending proof for a Bitcoin
   * attestation. `OtsNotAnchoredError` means the timestamp is still pending
   * and the call should be retried later.
   */
  readonly upgrade: (
    pendingProof: Uint8Array,
  ) => Effect.Effect<Buffer, OtsUpgradeFailure>;
  /**
   * Best-effort verification against the Bitcoin chain. Checks each Bitcoin
   * attestation of the proof, earliest block first, and returns the first
   * that verifies with the proof pruned to its path, so one faulty calendar
   * cannot fail a timestamp another calendar proves. Failures (including an
   * unreachable Esplora endpoint) are returned as a `network_error` status
   * instead of failing the caller, and stop the search, so a later block is
   * never kept over an earlier one that could not be checked.
   */
  readonly verify: (
    proof: Uint8Array,
    contentHash: string,
  ) => Effect.Effect<ProofVerification>;
}

interface OtsClientLike {
  readonly stamp: (hash: Buffer | string) => Promise<Buffer>;
  readonly upgrade: (proof: Buffer) => Promise<Buffer>;
  readonly verify: (
    proof: Buffer,
    originalDataHash?: Buffer | string,
  ) => Promise<VerificationResult>;
}

interface BitcoinPath {
  readonly height: number;
  readonly stamp: Timestamp;
}

/** Every path from `node` to one of its Bitcoin attestations, each as a new tree. */
const bitcoinPaths = (node: Timestamp): Array<BitcoinPath> => [
  ...node.attestations.flatMap((attestation) => {
    if (attestation.kind !== "bitcoin") {
      return [];
    }

    const stamp = new Timestamp(node.msg);
    stamp.addAttestation(attestation);

    return [{ height: attestation.height, stamp }];
  }),
  ...node.branches.flatMap((branch) =>
    bitcoinPaths(branch.stamp).map((path) => {
      const stamp = new Timestamp(node.msg);
      stamp.addExisting(branch.op, path.stamp);

      return { height: path.height, stamp };
    }),
  ),
];

/**
 * Bitcoin paths `verify` checks per proof, each costing two block explorer
 * requests: the bound `@otskit/client` applies within one proof. Each
 * calendar adds one path, so only a faulty calendar reaches it, and a proof
 * with paths left unchecked is reported as pending: the next upgrade asks the
 * calendars again.
 */
const MAX_BITCOIN_PATHS = 10;

/**
 * The proof pruned to each of its Bitcoin attestations, earliest block first.
 * Each calendar adds its own path to Bitcoin and
 * any one of them proves the timestamp, so a proof upgraded by the four
 * default calendars shrinks from about 5 KB to about 1.2 KB.
 */
const prunedBitcoinProofs = (proof: Uint8Array): Array<Buffer> => {
  const file = DetachedTimestampFile.deserialize(proof);

  return bitcoinPaths(file.timestamp)
    .toSorted((a, b) => a.height - b.height)
    .map(({ stamp }) =>
      Buffer.from(
        new DetachedTimestampFile(file.fileHashOp, stamp).serializeToBytes(),
      ),
    );
};

export const makeOpenTimestampsService = (
  client: OtsClientLike,
): OpenTimestampsOperations => ({
  stamp: (contentHash) =>
    Effect.tryPromise({
      try: () => client.stamp(contentHash),
      catch: (cause) =>
        new OtsStampError({
          message:
            cause instanceof StampError
              ? cause.message
              : "OpenTimestamps stamp operation failed",
          cause,
        }),
    }),
  upgrade: (pendingProof) =>
    Effect.tryPromise({
      try: () => client.upgrade(Buffer.from(pendingProof)),
      catch: (cause) => {
        if (cause instanceof UpgradeError) {
          return new OtsNotAnchoredError({
            message: "OpenTimestamps proof is not anchored in Bitcoin yet",
          });
        }

        if (cause instanceof ValidationError) {
          return new OtsInvalidProofError({
            message: `Stored OpenTimestamps pending proof is invalid: ${cause.message}`,
            cause,
          });
        }

        return new OtsUpgradeError({
          message:
            cause instanceof Error
              ? cause.message
              : "OpenTimestamps upgrade operation failed",
          cause,
        });
      },
    }),
  verify: (proof, contentHash) =>
    Effect.promise(async (): Promise<ProofVerification> => {
      try {
        const candidates = prunedBitcoinProofs(proof);
        let invalid: VerificationInvalid | undefined;

        for (const candidate of candidates.slice(0, MAX_BITCOIN_PATHS)) {
          const result = await client.verify(candidate, contentHash);

          if (result.status === "verified") {
            return { ...result, proof: candidate };
          }

          if (result.status !== "invalid") {
            return result;
          }

          invalid = result;
        }

        if (candidates.length > MAX_BITCOIN_PATHS) {
          return {
            status: "pending",
            reason: `None of the ${MAX_BITCOIN_PATHS} earliest Bitcoin attestations verify, ${candidates.length - MAX_BITCOIN_PATHS} more were not checked`,
          };
        }

        return (
          invalid ?? {
            status: "pending",
            reason: "No Bitcoin attestation found yet",
          }
        );
      } catch (error) {
        return {
          status: "network_error" as const,
          reason: error instanceof Error ? error.message : String(error),
        };
      }
    }),
});

export const OTS_TEST_PENDING_PROOF = Buffer.from("ots-test-pending-proof");

export const OTS_TEST_UPGRADED_PROOF = Buffer.from("ots-test-upgraded-proof");

export const OTS_TEST_VERIFIED_PROOF = Buffer.from("ots-test-verified-proof");

export const OTS_TEST_VERIFICATION: VerifiedProof = {
  status: "verified",
  blockHeight: 800_000,
  blockTime: 1_700_000_000,
  proof: OTS_TEST_VERIFIED_PROOF,
};

export class OpenTimestampsService extends Context.Service<
  OpenTimestampsService,
  OpenTimestampsOperations
>()("sigle/OpenTimestampsService") {
  static readonly layer: Layer.Layer<OpenTimestampsService> = Layer.sync(
    OpenTimestampsService,
    () => makeOpenTimestampsService(new OtsClient()),
  );

  static readonly layerTest = (
    overrides: Partial<OpenTimestampsOperations> = {},
  ): Layer.Layer<OpenTimestampsService> =>
    Layer.succeed(OpenTimestampsService, {
      stamp: () => Effect.succeed(OTS_TEST_PENDING_PROOF),
      upgrade: () => Effect.succeed(OTS_TEST_UPGRADED_PROOF),
      verify: () => Effect.succeed(OTS_TEST_VERIFICATION),
      ...overrides,
    });
}

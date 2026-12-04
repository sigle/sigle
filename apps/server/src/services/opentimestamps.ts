import type { VerificationResult, VerificationSuccess } from "@otskit/client";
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

export interface OpenTimestampsOperations {
  /**
   * Submits a SHA-256 hash (64 hex chars) to the calendars and returns the
   * serialized pending `.ots` proof.
   */
  readonly stamp: (contentHash: string) => Effect.Effect<Buffer, OtsStampError>;
  /**
   * Queries the calendars embedded in the pending proof for a Bitcoin
   * attestation and returns the proof pruned to its earliest one, see
   * `pruneToEarliestBitcoinAttestation`. `OtsNotAnchoredError` means the
   * timestamp is still pending and the call should be retried later.
   */
  readonly upgrade: (
    pendingProof: Uint8Array,
  ) => Effect.Effect<Buffer, OtsUpgradeFailure>;
  /**
   * Best-effort verification against the Bitcoin chain. Failures (including
   * an unreachable Esplora endpoint) are returned as a `network_error`
   * status instead of failing the caller.
   */
  readonly verify: (
    proof: Uint8Array,
    contentHash: string,
  ) => Effect.Effect<VerificationResult>;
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

/** The path from `node` to its earliest Bitcoin attestation, as a new tree. */
const earliestBitcoinPath = (node: Timestamp): BitcoinPath | undefined => {
  let earliest: BitcoinPath | undefined;

  for (const attestation of node.attestations) {
    if (
      attestation.kind === "bitcoin" &&
      (earliest === undefined || attestation.height < earliest.height)
    ) {
      const stamp = new Timestamp(node.msg);
      stamp.addAttestation(attestation);
      earliest = { height: attestation.height, stamp };
    }
  }

  for (const branch of node.branches) {
    const path = earliestBitcoinPath(branch.stamp);

    if (
      path !== undefined &&
      (earliest === undefined || path.height < earliest.height)
    ) {
      const stamp = new Timestamp(node.msg);
      stamp.addExisting(branch.op, path.stamp);
      earliest = { height: path.height, stamp };
    }
  }

  return earliest;
};

/**
 * Keeps only the path from the file digest to its earliest Bitcoin
 * attestation. Each calendar adds its own path to Bitcoin, and any one of
 * them proves the timestamp, so an upgraded proof from the four default
 * calendars shrinks from about 5 KB to about 1.2 KB, which is what Arweave
 * charges for. A proof without a Bitcoin attestation is returned unchanged.
 */
export const pruneToEarliestBitcoinAttestation = (
  proof: Uint8Array,
): Uint8Array => {
  const file = DetachedTimestampFile.deserialize(proof);
  const path = earliestBitcoinPath(file.timestamp);

  return path === undefined
    ? proof
    : new DetachedTimestampFile(file.fileHashOp, path.stamp).serializeToBytes();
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
      try: async () =>
        Buffer.from(
          pruneToEarliestBitcoinAttestation(
            await client.upgrade(Buffer.from(pendingProof)),
          ),
        ),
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
    Effect.promise(async () => {
      try {
        return await client.verify(Buffer.from(proof), contentHash);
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

export const OTS_TEST_VERIFICATION: VerificationSuccess = {
  status: "verified",
  blockHeight: 800_000,
  blockTime: 1_700_000_000,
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

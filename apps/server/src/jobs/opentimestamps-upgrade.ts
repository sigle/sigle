import { eq } from "drizzle-orm";
import { Data, Effect, Layer, Schedule, Schema } from "effect";
import type { TerminalJobError } from "@/queue/core";
import type { ArweaveUploadError } from "@/services/arweave";
import type { OtsUpgradeFailure } from "@/services/opentimestamps";
import { Database } from "@/db";
import { postOts, postRevision } from "@/db/schema";
import { defineJob, terminal } from "@/queue/core";
import { ArweaveService } from "@/services/arweave";
import { OpenTimestampsService } from "@/services/opentimestamps";

export const OPENTIMESTAMPS_UPGRADE_QUEUE_NAME = "opentimestamps-upgrade";

// Bitcoin confirmations usually arrive within an hour, but can take several
// hours under congestion: poll every 30 minutes for the first 48 hours. The
// calendars keep commitments far longer, and their outages look like "not
// anchored yet", so keep polling daily for a month before giving up.
const FREQUENT_UPGRADE_RETRIES = 96;

const DAILY_UPGRADE_RETRIES = 30;

export const OPENTIMESTAMPS_UPGRADE_MAX_ATTEMPTS =
  1 + FREQUENT_UPGRADE_RETRIES + DAILY_UPGRADE_RETRIES;

const upgradeRetrySchedule: Schedule.Schedule<unknown, number> =
  Schedule.jittered(
    Schedule.concat(
      Schedule.spaced("30 minutes").pipe(
        Schedule.upTo({ times: FREQUENT_UPGRADE_RETRIES }),
      ),
      Schedule.spaced("1 day"),
    ),
  );

export const OpenTimestampsUpgradeJobSchema = Schema.Struct({
  revisionId: Schema.String,
});

export type OpenTimestampsUpgradeJob =
  typeof OpenTimestampsUpgradeJobSchema.Type;

export class OtsPendingProofMissingError extends Data.TaggedError(
  "OtsPendingProofMissingError",
)<{
  readonly revisionId: string;
}> {}

export class OtsVerificationInvalidError extends Data.TaggedError(
  "OtsVerificationInvalidError",
)<{
  readonly revisionId: string;
  readonly reason: string;
}> {}

/**
 * Retryable error returned when the upgraded proof could not be checked
 * against Bitcoin: it has no Bitcoin attestation yet (`pending`), or the
 * Esplora endpoint failed (`network_error`).
 */
export class OtsVerificationPendingError extends Data.TaggedError(
  "OtsVerificationPendingError",
)<{
  readonly revisionId: string;
  readonly status: "pending" | "network_error";
  readonly reason: string;
}> {}

export const processOpenTimestampsUpgradeJob = (
  job: OpenTimestampsUpgradeJob,
): Effect.Effect<
  void,
  | OtsUpgradeFailure
  | OtsVerificationPendingError
  | TerminalJobError
  | ArweaveUploadError,
  Database | OpenTimestampsService | ArweaveService
> =>
  Effect.gen(function* () {
    const db = yield* Database;
    const ots = yield* OpenTimestampsService;
    const arweave = yield* ArweaveService;

    const [foundRevision] = yield* db
      .select({
        id: postRevision.id,
        postId: postRevision.postId,
        arweaveTxId: postRevision.arweaveTxId,
      })
      .from(postRevision)
      .where(eq(postRevision.id, job.revisionId))
      .limit(1)
      .pipe(Effect.orDie);

    if (!foundRevision) {
      return;
    }

    const [postOtsRow] = yield* db
      .select()
      .from(postOts)
      .where(eq(postOts.revisionId, job.revisionId))
      .limit(1)
      .pipe(Effect.orDie);

    if (!postOtsRow || postOtsRow.status === "UPGRADED") {
      return;
    }

    if (!postOtsRow.pendingProof) {
      return yield* terminal(
        new OtsPendingProofMissingError({ revisionId: job.revisionId }),
      );
    }

    // A malformed proof can never be upgraded: fail fast instead of burning
    // through the 48h retry window.
    const proof = yield* ots
      .upgrade(postOtsRow.pendingProof)
      .pipe(
        Effect.catchTag("OtsInvalidProofError", (error) =>
          Effect.fail(terminal(error)),
        ),
      );

    const verification = yield* ots.verify(proof, postOtsRow.contentHash);

    // An invalid verification means the digest does not match the proof or
    // the Bitcoin block. Never record that proof as anchored.
    if (verification.status === "invalid") {
      return yield* terminal(
        new OtsVerificationInvalidError({
          revisionId: job.revisionId,
          reason: verification.reason,
        }),
      );
    }

    // Only a proof verified against a Bitcoin block is recorded as anchored;
    // otherwise keep the pending proof and retry later.
    if (verification.status !== "verified") {
      return yield* new OtsVerificationPendingError({
        revisionId: job.revisionId,
        status: verification.status,
        reason: verification.reason,
      });
    }

    const uploaded = yield* arweave.uploadFile({
      file: proof,
      contentType: "application/vnd.opentimestamps.ots",
      tags: [
        { name: "Original-Tx", value: foundRevision.arweaveTxId },
        { name: "Root-TX", value: foundRevision.arweaveTxId },
        { name: "Type", value: "opentimestamps" },
      ],
    });

    yield* db
      .update(postOts)
      .set({
        status: "UPGRADED",
        otsTxId: uploaded.id,
        pendingProof: null,
        bitcoinBlockHeight: verification.blockHeight,
        bitcoinBlockHash: verification.blockHash ?? null,
        bitcoinTimestamp: new Date(verification.blockTime * 1000),
        updatedAt: new Date(),
      })
      .where(eq(postOts.revisionId, job.revisionId))
      .pipe(Effect.orDie);

    yield* Effect.logInfo("OpenTimestamps proof upgraded", {
      postId: foundRevision.postId,
      revisionId: job.revisionId,
      otsTxId: uploaded.id,
      bitcoinBlockHeight: verification.blockHeight,
    });
  });

/**
 * Marks the proof as failed so it stops being retried automatically. The
 * dead-lettered queue job can be re-queued through the admin API, which runs
 * this handler again.
 */
export const markOpenTimestampsFailed = (
  job: OpenTimestampsUpgradeJob,
): Effect.Effect<void, never, Database> =>
  Effect.gen(function* () {
    const db = yield* Database;

    yield* db
      .update(postOts)
      .set({ status: "FAILED", updatedAt: new Date() })
      .where(eq(postOts.revisionId, job.revisionId))
      .pipe(
        Effect.retry({
          schedule: Schedule.exponential("100 millis"),
          times: 3,
        }),
        Effect.catchCause((cause) =>
          Effect.logError(
            `Failed to mark revision ${job.revisionId} OpenTimestamps proof as FAILED`,
            cause,
          ),
        ),
      );
  });

export const opentimestampsUpgradeJob = defineJob({
  name: OPENTIMESTAMPS_UPGRADE_QUEUE_NAME,
  payload: OpenTimestampsUpgradeJobSchema,
  maxAttempts: OPENTIMESTAMPS_UPGRADE_MAX_ATTEMPTS,
  retrySchedule: upgradeRetrySchedule,
  concurrency: 2,
  process: (job) => processOpenTimestampsUpgradeJob(job),
  onFinalFailure: (job) => markOpenTimestampsFailed(job),
  reportPayload: (job) => ({ revisionId: job.revisionId }),
});

export const OpenTimestampsUpgradeWorkerLive = opentimestampsUpgradeJob
  .workerLayer()
  .pipe(Layer.provideMerge(opentimestampsUpgradeJob.layer));

import { eq } from "drizzle-orm";
import { Effect, Layer, Schedule, Schema } from "effect";
import type { JobQueue } from "@/queue/core";
import type { OtsStampError } from "@/services/opentimestamps";
import { Database } from "@/db";
import { postOts } from "@/db/schema";
import { defineJob } from "@/queue/core";
import { OpenTimestampsService } from "@/services/opentimestamps";
import type { OpenTimestampsUpgradeJobSchema } from "./opentimestamps-upgrade";
import { opentimestampsUpgradeJob } from "./opentimestamps-upgrade";

export const OPENTIMESTAMPS_STAMP_QUEUE_NAME = "opentimestamps-stamp";

// The calendars answer within seconds when reachable. Back off up to 15
// minutes between attempts so 30 attempts ride out about 6 hours of calendar
// outage before the proof is marked FAILED.
export const OPENTIMESTAMPS_STAMP_MAX_ATTEMPTS = 30;

const stampRetrySchedule: Schedule.Schedule<unknown, number> =
  Schedule.jittered(
    Schedule.min([
      Schedule.exponential("10 seconds"),
      Schedule.spaced("15 minutes"),
    ]),
  );

export const OpenTimestampsStampJobSchema = Schema.Struct({
  revisionId: Schema.String,
});

export type OpenTimestampsStampJob = typeof OpenTimestampsStampJobSchema.Type;

export const otsStampJobId = (revisionId: string): string =>
  `ots-stamp:${revisionId}`;

export const otsUpgradeJobId = (revisionId: string): string =>
  `ots-upgrade:${revisionId}`;

export const processOpenTimestampsStampJob = (
  job: OpenTimestampsStampJob,
): Effect.Effect<
  void,
  OtsStampError,
  | Database
  | OpenTimestampsService
  | JobQueue<typeof OpenTimestampsUpgradeJobSchema>
> =>
  Effect.gen(function* () {
    const db = yield* Database;
    const ots = yield* OpenTimestampsService;

    const [postOtsRow] = yield* db
      .select({
        status: postOts.status,
        contentHash: postOts.contentHash,
        pendingProof: postOts.pendingProof,
      })
      .from(postOts)
      .where(eq(postOts.revisionId, job.revisionId))
      .limit(1)
      .pipe(Effect.orDie);

    if (!postOtsRow || postOtsRow.status === "UPGRADED") {
      return;
    }

    // A pending proof already exists (e.g. this job was retried after the
    // upgrade offer failed): make sure the upgrade is scheduled.
    if (postOtsRow.pendingProof === null) {
      const proof = yield* ots.stamp(postOtsRow.contentHash);

      yield* db
        .update(postOts)
        .set({
          status: "PENDING",
          pendingProof: proof,
          updatedAt: new Date(),
        })
        .where(eq(postOts.revisionId, job.revisionId))
        .pipe(Effect.orDie);
    }

    yield* opentimestampsUpgradeJob
      .offer(
        { revisionId: job.revisionId },
        { id: otsUpgradeJobId(job.revisionId) },
      )
      .pipe(Effect.orDie);
  });

export const markOpenTimestampsStampFailed = (
  job: OpenTimestampsStampJob,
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
            `Failed to mark revision ${job.revisionId} OpenTimestamps stamp as FAILED`,
            cause,
          ),
        ),
      );
  });

export const opentimestampsStampJob = defineJob({
  name: OPENTIMESTAMPS_STAMP_QUEUE_NAME,
  payload: OpenTimestampsStampJobSchema,
  maxAttempts: OPENTIMESTAMPS_STAMP_MAX_ATTEMPTS,
  retrySchedule: stampRetrySchedule,
  concurrency: 2,
  process: (job) => processOpenTimestampsStampJob(job),
  onFinalFailure: (job) => markOpenTimestampsStampFailed(job),
  reportPayload: (job) => ({ revisionId: job.revisionId }),
});

export const OpenTimestampsStampWorkerLive = opentimestampsStampJob
  .workerLayer()
  .pipe(
    Layer.provideMerge(opentimestampsStampJob.layer),
    Layer.provideMerge(opentimestampsUpgradeJob.layer),
  );

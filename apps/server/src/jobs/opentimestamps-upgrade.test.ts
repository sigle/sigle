import { describe, expect, it } from "@effect/vitest";
import { eq } from "drizzle-orm";
import { Duration, Effect, Exit, Layer, Option, Schedule } from "effect";
import type { QueueStats } from "@/queue/admin";
import type { ArweaveUploadOptions } from "@/services/arweave";
import type { OpenTimestampsOperations } from "@/services/opentimestamps";
import { AppConfig } from "@/config";
import { Database } from "@/db";
import { postOts } from "@/db/schema";
import { makeQueuesTestLayer } from "@/jobs";
import { JobAdminService } from "@/queue/admin";
import { ArweaveService } from "@/services/arweave";
import { ImageFetchClient } from "@/services/image-fetch";
import { ImageProcessingService } from "@/services/image-processing";
import {
  OTS_TEST_UPGRADED_PROOF,
  OTS_TEST_VERIFICATION,
  OpenTimestampsService,
  OtsInvalidProofError,
  OtsNotAnchoredError,
} from "@/services/opentimestamps";
import { PostHogService } from "@/services/posthog";
import {
  createTestPost,
  createTestPostOts,
  createTestPostRevision,
  createTestUser,
  totalRetryWindow,
} from "@/test/helpers";
import { TestDatabaseLayer } from "@/test/layer";
import {
  opentimestampsUpgradeJob,
  processOpenTimestampsUpgradeJob,
} from "./opentimestamps-upgrade";

const PENDING_PROOF = Buffer.from("pending-proof");

const makeUpgradeTestLayer = (options: {
  readonly upgrade?: OpenTimestampsOperations["upgrade"];
  readonly verify?: OpenTimestampsOperations["verify"];
  readonly uploads?: Array<ArweaveUploadOptions>;
  readonly enableWorkers?: boolean;
}) => {
  const operations: OpenTimestampsOperations = {
    stamp: () => Effect.succeed(OTS_TEST_UPGRADED_PROOF),
    upgrade: options.upgrade ?? (() => Effect.succeed(OTS_TEST_UPGRADED_PROOF)),
    verify: options.verify ?? (() => Effect.succeed(OTS_TEST_VERIFICATION)),
  };

  return makeQueuesTestLayer({
    pollInterval: "15 millis",
    enableWorkers: options.enableWorkers ?? false,
    maxAttempts: 2,
    retrySchedule: Schedule.spaced("0 millis"),
  }).pipe(
    Layer.provideMerge(OpenTimestampsService.layerTest(operations)),
    Layer.provideMerge(ArweaveService.layerTest(options.uploads ?? [])),
    Layer.provideMerge(PostHogService.layerTest()),
    Layer.provideMerge(AppConfig.layerTest()),
    Layer.provideMerge(ImageProcessingService.layer),
    Layer.provideMerge(ImageFetchClient.layerTest),
    Layer.provideMerge(TestDatabaseLayer),
  );
};

const revisionIdFor = (postId: string): string => `${postId}:r1`;

const seedPostWithPendingProof = (options: {
  readonly postId: string;
  readonly arweaveTxId?: string;
  readonly status?: "PENDING" | "FAILED";
}) =>
  Effect.gen(function* () {
    const user = yield* createTestUser();
    const revisionId = revisionIdFor(options.postId);

    yield* createTestPost({
      id: options.postId,
      revisionId,
      userId: user.id,
      arweaveTxId: options.arweaveTxId ?? `ar-${options.postId}`,
    });

    yield* createTestPostOts({
      revisionId,
      postId: options.postId,
      status: options.status ?? "PENDING",
      contentHash: "c".repeat(64),
      pendingProof: PENDING_PROOF,
    });

    return { userId: user.id, revisionId };
  });

const waitForPostOtsStatus = (revisionId: string, status: string) =>
  Effect.gen(function* () {
    const db = yield* Database;

    for (let attempt = 0; attempt < 200; attempt++) {
      const [row] = yield* db
        .select({ status: postOts.status })
        .from(postOts)
        .where(eq(postOts.revisionId, revisionId))
        .limit(1)
        .pipe(Effect.orDie);

      if (row?.status === status) {
        return;
      }

      yield* Effect.sleep("20 millis");
    }

    return yield* Effect.die(
      new Error(`timed out waiting for post_ots ${revisionId} to be ${status}`),
    );
  });

const findUpgradeQueue = (stats: ReadonlyArray<QueueStats>) =>
  stats.find((queue) => queue.queueName === opentimestampsUpgradeJob.name);

describe("opentimestamps upgrade job", () => {
  it.effect(
    "upgrades, verifies, uploads the proof to Arweave and records Bitcoin info",
    () => {
      const uploads: Array<ArweaveUploadOptions> = [];

      return Effect.gen(function* () {
        const db = yield* Database;

        const { revisionId } = yield* seedPostWithPendingProof({
          postId: "post-success",
        });

        yield* processOpenTimestampsUpgradeJob({ revisionId });

        const [row] = yield* db
          .select()
          .from(postOts)
          .where(eq(postOts.revisionId, revisionId));

        expect({
          status: row?.status,
          otsTxId: row?.otsTxId,
          pendingProof: row?.pendingProof,
          bitcoinBlockHeight: row?.bitcoinBlockHeight,
          bitcoinTimestamp: row?.bitcoinTimestamp,
          uploadContentType: uploads[0]?.contentType,
          uploadFile: uploads[0]?.file,
          uploadTags: uploads[0]?.tags,
        }).toStrictEqual({
          status: "UPGRADED",
          otsTxId: "arweave-test-upload-id",
          pendingProof: null,
          bitcoinBlockHeight: OTS_TEST_VERIFICATION.blockHeight,
          bitcoinTimestamp: new Date(OTS_TEST_VERIFICATION.blockTime * 1000),
          uploadContentType: "application/vnd.opentimestamps.ots",
          uploadFile: OTS_TEST_UPGRADED_PROOF,
          uploadTags: [
            { name: "Original-Tx", value: "ar-post-success" },
            { name: "Root-TX", value: "ar-post-success" },
            { name: "Type", value: "opentimestamps" },
          ],
        });
      }).pipe(Effect.provide(makeUpgradeTestLayer({ uploads })));
    },
  );

  it.effect(
    "fails with a retryable error when Bitcoin has not confirmed yet",
    () =>
      Effect.gen(function* () {
        const { revisionId } = yield* seedPostWithPendingProof({
          postId: "post-pending",
        });

        const exit = yield* Effect.exit(
          processOpenTimestampsUpgradeJob({ revisionId }),
        );

        expect(Exit.isFailure(exit)).toBe(true);

        if (Exit.isFailure(exit)) {
          const error = Exit.findErrorOption(exit);

          expect(Option.isSome(error)).toBe(true);

          if (Option.isSome(error)) {
            expect(error.value._tag).toBe("OtsNotAnchoredError");
          }
        }
      }).pipe(
        Effect.provide(
          makeUpgradeTestLayer({
            upgrade: () =>
              Effect.fail(
                new OtsNotAnchoredError({ message: "not anchored yet" }),
              ),
          }),
        ),
      ),
  );

  it.effect(
    "fails fast with a terminal error when the stored proof is invalid",
    () =>
      Effect.gen(function* () {
        const { revisionId } = yield* seedPostWithPendingProof({
          postId: "post-invalid",
        });

        const exit = yield* Effect.exit(
          processOpenTimestampsUpgradeJob({ revisionId }),
        );

        expect(Exit.isFailure(exit)).toBe(true);

        if (Exit.isFailure(exit)) {
          const error = Exit.findErrorOption(exit);

          expect(Option.isSome(error)).toBe(true);

          if (Option.isSome(error)) {
            expect(error.value._tag).toBe("TerminalJobError");
          }
        }
      }).pipe(
        Effect.provide(
          makeUpgradeTestLayer({
            upgrade: () =>
              Effect.fail(
                new OtsInvalidProofError({
                  message: "invalid proof",
                  cause: new Error("invalid proof"),
                }),
              ),
          }),
        ),
      ),
  );

  for (const verification of [
    { status: "pending" as const, reason: "No Bitcoin attestation found" },
    { status: "network_error" as const, reason: "Esplora is unavailable" },
  ]) {
    it.effect(
      `keeps the proof pending and retries when verification is ${verification.status}`,
      () => {
        const uploads: Array<ArweaveUploadOptions> = [];
        const postId = `post-unverified-${verification.status}`;

        return Effect.gen(function* () {
          const db = yield* Database;

          const { revisionId } = yield* seedPostWithPendingProof({ postId });

          const exit = yield* Effect.exit(
            processOpenTimestampsUpgradeJob({ revisionId }),
          );

          const error = Exit.isFailure(exit)
            ? Option.getOrUndefined(Exit.findErrorOption(exit))
            : undefined;

          const [row] = yield* db
            .select()
            .from(postOts)
            .where(eq(postOts.revisionId, revisionId));

          expect({
            errorTag: error?._tag,
            status: row?.status,
            pendingProof: row?.pendingProof,
            otsTxId: row?.otsTxId,
            uploads: uploads.length,
          }).toStrictEqual({
            errorTag: "OtsVerificationPendingError",
            status: "PENDING",
            pendingProof: PENDING_PROOF,
            otsTxId: null,
            uploads: 0,
          });
        }).pipe(
          Effect.provide(
            makeUpgradeTestLayer({
              uploads,
              verify: () => Effect.succeed(verification),
            }),
          ),
        );
      },
    );
  }

  it.effect("keeps polling an unanchored proof for weeks", () =>
    Effect.gen(function* () {
      const window = yield* totalRetryWindow(opentimestampsUpgradeJob);

      expect(Duration.toDays(window)).toBeGreaterThanOrEqual(14);
    }),
  );

  it.live(
    "marks the proof FAILED and skips the upload when verification is invalid",
    () => {
      const uploads: Array<ArweaveUploadOptions> = [];

      return Effect.gen(function* () {
        const admin = yield* JobAdminService;

        const { revisionId } = yield* seedPostWithPendingProof({
          postId: "post-invalid-verification",
        });
        yield* opentimestampsUpgradeJob.offer(
          { revisionId },
          { id: `ots-upgrade:${revisionId}` },
        );

        yield* waitForPostOtsStatus(revisionId, "FAILED");

        const upgradeStats = findUpgradeQueue(yield* admin.getQueueStats);

        expect({
          completed: upgradeStats?.completed,
          failed: upgradeStats?.failed,
          uploads: uploads.length,
        }).toStrictEqual({ completed: 0, failed: 1, uploads: 0 });
      }).pipe(
        Effect.provide(
          makeUpgradeTestLayer({
            enableWorkers: true,
            uploads,
            verify: () =>
              Effect.succeed({
                status: "invalid" as const,
                reason: "File hash does not match proof",
              }),
          }),
        ),
      );
    },
  );

  it.live(
    "marks the proof as FAILED after exhausting retries when not anchored",
    () => {
      const uploads: Array<ArweaveUploadOptions> = [];

      return Effect.gen(function* () {
        const admin = yield* JobAdminService;

        const { revisionId } = yield* seedPostWithPendingProof({
          postId: "post-exhausted",
        });
        yield* opentimestampsUpgradeJob.offer(
          { revisionId },
          { id: `ots-upgrade:${revisionId}` },
        );

        yield* waitForPostOtsStatus(revisionId, "FAILED");

        const upgradeStats = findUpgradeQueue(yield* admin.getQueueStats);

        expect({
          failed: upgradeStats?.failed,
          uploads: uploads.length,
        }).toStrictEqual({ failed: 1, uploads: 0 });
      }).pipe(
        Effect.provide(
          makeUpgradeTestLayer({
            enableWorkers: true,
            uploads,
            upgrade: () =>
              Effect.fail(
                new OtsNotAnchoredError({ message: "not anchored yet" }),
              ),
          }),
        ),
      );
    },
  );

  it.live("marks the proof as FAILED immediately on invalid proofs", () => {
    const uploads: Array<ArweaveUploadOptions> = [];

    return Effect.gen(function* () {
      const admin = yield* JobAdminService;

      const { revisionId } = yield* seedPostWithPendingProof({
        postId: "post-terminal",
      });
      yield* opentimestampsUpgradeJob.offer(
        { revisionId },
        { id: `ots-upgrade:${revisionId}` },
      );

      yield* waitForPostOtsStatus(revisionId, "FAILED");

      const upgradeStats = findUpgradeQueue(yield* admin.getQueueStats);

      expect({
        completed: upgradeStats?.completed,
        failed: upgradeStats?.failed,
        uploads: uploads.length,
      }).toStrictEqual({ completed: 0, failed: 1, uploads: 0 });
    }).pipe(
      Effect.provide(
        makeUpgradeTestLayer({
          enableWorkers: true,
          uploads,
          upgrade: () =>
            Effect.fail(
              new OtsInvalidProofError({
                message: "invalid proof",
                cause: new Error("invalid proof"),
              }),
            ),
        }),
      ),
    );
  });

  it.live("admin can retry a failed upgrade via a re-offered job", () =>
    Effect.gen(function* () {
      const db = yield* Database;
      const admin = yield* JobAdminService;

      const { revisionId } = yield* seedPostWithPendingProof({
        postId: "post-retry",
        status: "FAILED",
      });

      yield* opentimestampsUpgradeJob.offer(
        { revisionId },
        { id: `ots-upgrade:${revisionId}` },
      );

      yield* waitForPostOtsStatus(revisionId, "UPGRADED");

      const [row] = yield* db
        .select({ otsTxId: postOts.otsTxId })
        .from(postOts)
        .where(eq(postOts.revisionId, revisionId));

      const upgradeStats = findUpgradeQueue(yield* admin.getQueueStats);

      expect({
        otsTxId: row?.otsTxId,
        completed: upgradeStats?.completed,
      }).toStrictEqual({
        otsTxId: "arweave-test-upload-id",
        completed: 1,
      });
    }).pipe(Effect.provide(makeUpgradeTestLayer({ enableWorkers: true }))),
  );

  it.effect(
    "tags the exact revision's Arweave tx even when a newer revision is current",
    () => {
      const uploads: Array<ArweaveUploadOptions> = [];

      return Effect.gen(function* () {
        const db = yield* Database;
        const user = yield* createTestUser();

        // Revision 2 is current on `post`, while revision 1 is still upgrading.
        yield* createTestPost({
          id: "post-edited",
          currentRevision: 2,
          revisionId: "post-edited:r2",
          arweaveTxId: "ar-rev-2",
          userId: user.id,
        });
        yield* createTestPostRevision({
          id: "post-edited:r1",
          postId: "post-edited",
          revision: 1,
          arweaveTxId: "ar-rev-1",
          userId: user.id,
        });
        yield* createTestPostOts({
          revisionId: "post-edited:r1",
          postId: "post-edited",
          status: "PENDING",
          contentHash: "1".repeat(64),
          pendingProof: PENDING_PROOF,
        });
        yield* createTestPostOts({
          revisionId: "post-edited:r2",
          postId: "post-edited",
          status: "PENDING",
          contentHash: "2".repeat(64),
          pendingProof: PENDING_PROOF,
        });

        yield* processOpenTimestampsUpgradeJob({
          revisionId: "post-edited:r1",
        });

        const [rev1Ots] = yield* db
          .select({ status: postOts.status, otsTxId: postOts.otsTxId })
          .from(postOts)
          .where(eq(postOts.revisionId, "post-edited:r1"));

        const [rev2Ots] = yield* db
          .select({ status: postOts.status, otsTxId: postOts.otsTxId })
          .from(postOts)
          .where(eq(postOts.revisionId, "post-edited:r2"));

        expect({
          uploadTags: uploads[0]?.tags,
          rev1Status: rev1Ots?.status,
          rev2Status: rev2Ots?.status,
        }).toStrictEqual({
          uploadTags: [
            { name: "Original-Tx", value: "ar-rev-1" },
            { name: "Root-TX", value: "ar-rev-1" },
            { name: "Type", value: "opentimestamps" },
          ],
          rev1Status: "UPGRADED",
          rev2Status: "PENDING",
        });
      }).pipe(Effect.provide(makeUpgradeTestLayer({ uploads })));
    },
  );
});

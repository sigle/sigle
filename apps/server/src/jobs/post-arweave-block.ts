import { and, asc, eq, gt, isNull, or } from "drizzle-orm";
import { Effect, Layer, Schedule } from "effect";
import { Database } from "@/db";
import { post, postRevision } from "@/db/schema";
import { ArweaveService, BLOCK_HEIGHTS_MAX_IDS } from "@/services/arweave";

// Turbo bundles posts into an Arweave transaction that is usually mined
// within an hour of the upload.
const POST_ARWEAVE_BLOCK_INTERVAL = "1 hour";

interface PendingRevision {
  readonly id: string;
  readonly postId: string;
  readonly arweaveTxId: string;
  readonly createdAt: Date;
}

/**
 * Records the Arweave block height of post revisions whose transaction the
 * gateway reports as mined, and syncs the materialized block height on `post`
 * when the revision is still the post's current Arweave transaction. Every
 * pending revision is checked, page by page, so transactions the gateway never
 * indexes don't hold back the others.
 */
export const recordPostArweaveBlocks = Effect.gen(function* () {
  const db = yield* Database;
  const arweave = yield* ArweaveService;

  let after: PendingRevision | undefined = undefined;
  let pageSize: number;
  let recorded = 0;

  do {
    const pending: ReadonlyArray<PendingRevision> = yield* db
      .select({
        id: postRevision.id,
        postId: postRevision.postId,
        arweaveTxId: postRevision.arweaveTxId,
        createdAt: postRevision.createdAt,
      })
      .from(postRevision)
      .where(
        and(
          isNull(postRevision.arweaveBlockHeight),
          after === undefined
            ? undefined
            : or(
                gt(postRevision.createdAt, after.createdAt),
                and(
                  eq(postRevision.createdAt, after.createdAt),
                  gt(postRevision.id, after.id),
                ),
              ),
        ),
      )
      .orderBy(asc(postRevision.createdAt), asc(postRevision.id))
      .limit(BLOCK_HEIGHTS_MAX_IDS)
      .pipe(Effect.orDie);

    if (pending.length > 0) {
      const blockHeights = yield* arweave.getBlockHeights(
        pending.map((row) => row.arweaveTxId),
      );

      for (const row of pending) {
        const blockHeight = blockHeights.get(row.arweaveTxId);

        if (blockHeight !== undefined) {
          yield* db
            .transaction((tx) =>
              Effect.gen(function* () {
                yield* tx
                  .update(postRevision)
                  .set({ arweaveBlockHeight: blockHeight })
                  .where(eq(postRevision.id, row.id));

                yield* tx
                  .update(post)
                  .set({ arweaveBlockHeight: blockHeight })
                  .where(
                    and(
                      eq(post.id, row.postId),
                      eq(post.arweaveTxId, row.arweaveTxId),
                    ),
                  );
              }),
            )
            .pipe(Effect.orDie);

          recorded++;
        }
      }
    }

    pageSize = pending.length;
    after = pending.at(-1);
  } while (pageSize === BLOCK_HEIGHTS_MAX_IDS);

  if (recorded > 0) {
    yield* Effect.logInfo("Recorded post Arweave block heights", { recorded });
  }

  return { recorded };
});

export const PostArweaveBlockLive = Layer.effectDiscard(
  recordPostArweaveBlocks.pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Recording post Arweave block heights failed", cause),
    ),
    Effect.repeat(Schedule.spaced(POST_ARWEAVE_BLOCK_INTERVAL)),
    Effect.interruptible,
    Effect.forkScoped,
  ),
);

import type { SQL } from "drizzle-orm";
import { TEG_NFT_ASSET_IDENTIFIER } from "@sigle/sdk";
import { and, eq, gte, inArray, ne } from "drizzle-orm";
import { Array, Context, Data, Effect, Layer, Order, Schema } from "effect";
import {
  FetchHttpClient,
  HttpClientRequest,
  HttpClientResponse,
} from "effect/http";
import type { DatabaseClient } from "@/db";
import type { userPlans } from "@/db/schema";
import { AppConfig } from "@/config";
import { Database } from "@/db";
import { draft, postRevision, user, walletAddress } from "@/db/schema";
import { makeStacksApiClient, STACKS_API_TIMEOUT } from "@/services/stacks-api";

export type UserPlan = (typeof userPlans)[number];

/** Rolling window of the daily limits. */
export const DAILY_LIMIT_WINDOW_MILLIS = 24 * 60 * 60 * 1000;

/** Posts a user can publish per {@link DAILY_LIMIT_WINDOW_MILLIS}. */
export const PUBLISH_LIMITS: Record<UserPlan, number> = {
  free: 1,
  pro: 20,
};

const KIB = 1024;

const MIB = 1024 * KIB;

/**
 * Largest post a user can publish, in UTF-8 bytes of the signed metadata JSON
 * uploaded to Arweave. Sigle pays for every upload by the byte, so this bounds
 * what a publish costs, with `PUBLISH_LIMITS` bounding how many. Far above a
 * long post, which takes tens of KiB.
 */
export const PUBLISH_MAX_BYTES: Record<UserPlan, number> = {
  free: 256 * KIB,
  pro: 1 * MIB,
};

/**
 * A size in bytes as KiB, or MiB from 1 MiB, rounded up so a size over a
 * limit never reads as the limit: "256 KiB", "1.1 MiB".
 */
export const formatPublishSize = (bytes: number): string =>
  bytes >= MIB
    ? `${Math.ceil((bytes / MIB) * 10) / 10} MiB`
    : `${Math.ceil(bytes / KIB)} KiB`;

/**
 * Usage of a daily limit from the times of the counted actions: how many, and
 * when the next action is allowed (null when none is counted). Under or at the
 * limit, that is when the oldest leaves the window. Over a lowered limit, more
 * of them have to leave it first.
 */
const toDailyUsage = (times: ReadonlyArray<Date>, limit: number) => {
  const sorted = Array.sort(
    Array.map(times, (time) => time.getTime()),
    Order.Number,
  );
  const freeing = sorted[Math.max(0, sorted.length - limit)];

  return {
    used: times.length,
    resetsAt:
      freeing === undefined
        ? null
        : new Date(freeing + DAILY_LIMIT_WINDOW_MILLIS),
  };
};

interface PublishUsageOptions {
  readonly now: Date;
  /** The limit the publishes count against, see `toDailyUsage`. */
  readonly limit: number;
  /**
   * The draft being published, left out: its earlier publish request is
   * replaced by this one.
   */
  readonly excludeDraftId?: string;
}

/**
 * Publishes counted against a daily limit, and when the oldest of them leaves
 * the window (null when none): post revisions published via Sigle in the last
 * 24 hours, and the drafts being published. Externally indexed posts have
 * `fromDraft = false` and do not count, nor do failed publishes. A single
 * statement, so a draft turning into a post revision meanwhile is counted once.
 *
 * `isCounted` selects whose publishes count from their user ID column, so the
 * per-user and per-plan limits count publishes the same way.
 */
const findPublishUsage = (
  db: DatabaseClient,
  isCounted: (
    userIdColumn: typeof postRevision.userId | typeof draft.userId,
  ) => SQL,
  { now, limit, excludeDraftId }: PublishUsageOptions,
) =>
  Effect.gen(function* () {
    const windowStart = new Date(now.getTime() - DAILY_LIMIT_WINDOW_MILLIS);

    const publishes = yield* db
      .select({ at: postRevision.createdAt })
      .from(postRevision)
      .where(
        and(
          isCounted(postRevision.userId),
          eq(postRevision.fromDraft, true),
          gte(postRevision.createdAt, windowStart),
        ),
      )
      .unionAll(
        db
          .select({ at: draft.updatedAt })
          .from(draft)
          .where(
            and(
              isCounted(draft.userId),
              inArray(draft.txStatus, ["PENDING", "PROCESSING"]),
              // A publish stuck in flight for a day no longer counts.
              gte(draft.updatedAt, windowStart),
              excludeDraftId === undefined
                ? undefined
                : ne(draft.id, excludeDraftId),
            ),
          ),
      )
      .pipe(Effect.orDie);

    return toDailyUsage(
      publishes.map(({ at }) => at),
      limit,
    );
  });

/**
 * Publishes of a user counted against their daily limit, see
 * {@link findPublishUsage}.
 */
export const findUserPublishUsage = (
  db: DatabaseClient,
  { userId, ...options }: PublishUsageOptions & { readonly userId: string },
) => findPublishUsage(db, (userIdColumn) => eq(userIdColumn, userId), options);

/**
 * Publishes of every user currently on a plan, counted against the global
 * daily limit of the plan, see {@link findPublishUsage}.
 */
export const findPlanPublishUsage = (
  db: DatabaseClient,
  { plan, ...options }: PublishUsageOptions & { readonly plan: UserPlan },
) =>
  findPublishUsage(
    db,
    (userIdColumn) =>
      inArray(
        userIdColumn,
        db.select({ id: user.id }).from(user).where(eq(user.plan, plan)),
      ),
    options,
  );

const NftBalancesResponse = Schema.Struct({ total: Schema.Int });

export class NftHoldingsError extends Data.TaggedError("NftHoldingsError")<{
  readonly cause: unknown;
  readonly message: string;
}> {}

export interface PlanClient {
  /** Whether the Stacks address holds at least one Explorer Guild NFT. */
  readonly hasTegNft: (
    address: string,
  ) => Effect.Effect<boolean, NftHoldingsError>;
  /**
   * The plan the user's wallets qualify for: Pro when one of them holds an
   * Explorer Guild NFT, or on testnet is in `PRO_ADDRESSES`. Stores nothing.
   */
  readonly findUserPlan: (
    userId: string,
  ) => Effect.Effect<UserPlan, NftHoldingsError>;
  /**
   * Stores the plan from `findUserPlan` on the user. A failed check stores
   * nothing, so the stored plan is kept.
   */
  readonly checkUserPlan: (
    userId: string,
  ) => Effect.Effect<UserPlan, NftHoldingsError>;
}

export const makePlanService = Effect.gen(function* () {
  const config = yield* AppConfig;
  const db = yield* Database;

  const stacksApi = yield* makeStacksApiClient;

  const hasTegNft = (address: string) =>
    Effect.gen(function* () {
      // The collection does not exist on testnet, so no address can hold it.
      if (config.STACKS_ENV !== "mainnet") {
        return false;
      }

      const { total } = yield* HttpClientRequest.get(
        `/extended/v3/principals/${encodeURIComponent(address)}/balances/nft`,
      ).pipe(
        HttpClientRequest.setUrlParams({
          asset_identifier: TEG_NFT_ASSET_IDENTIFIER,
          limit: "1",
        }),
        stacksApi.execute,
        Effect.flatMap(HttpClientResponse.schemaBodyJson(NftBalancesResponse)),
        Effect.timeout(STACKS_API_TIMEOUT),
        Effect.mapError(
          (cause) =>
            new NftHoldingsError({
              cause,
              message: `Stacks NFT balances request failed: ${cause.message}`,
            }),
        ),
      );

      return total > 0;
    });

  const findUserPlan = (userId: string) =>
    Effect.gen(function* () {
      const wallets = yield* db
        .select({ address: walletAddress.address })
        .from(walletAddress)
        .where(eq(walletAddress.userId, userId))
        .pipe(Effect.orDie);

      for (const { address } of wallets) {
        if (
          (config.STACKS_ENV === "testnet" &&
            config.PRO_ADDRESSES.includes(address)) ||
          (yield* hasTegNft(address))
        ) {
          return "pro" as const;
        }
      }

      return "free" as const;
    });

  const checkUserPlan = (userId: string) =>
    Effect.gen(function* () {
      const plan = yield* findUserPlan(userId);

      yield* db
        .update(user)
        .set({ plan, planCheckedAt: new Date() })
        .where(eq(user.id, userId))
        .pipe(Effect.orDie);

      return plan;
    });

  return { hasTegNft, findUserPlan, checkUserPlan } satisfies PlanClient;
});

export class PlanService extends Context.Service<PlanService, PlanClient>()(
  "sigle/PlanService",
) {
  static readonly layer: Layer.Layer<PlanService, never, AppConfig | Database> =
    Layer.effect(PlanService, makePlanService).pipe(
      Layer.provide(FetchHttpClient.layer),
    );
}

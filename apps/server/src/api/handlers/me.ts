import { and, eq, inArray } from "drizzle-orm";
import { DateTime, Effect } from "effect";
import { HttpApiBuilder } from "effect/http-api";
import { randomInt } from "node:crypto";
import type { MyPostListQuery, PostVisibilityPayload } from "@/api/groups/me";
import { SigleApi } from "@/api";
import {
  checkDraftContentTotal,
  checkDraftCountLimit,
  toDraft,
} from "@/api/handlers/drafts";
import { findPostList } from "@/api/handlers/posts";
import { CurrentUser } from "@/api/middleware/auth-user";
import { InternalServerError, NotFound } from "@/api/schemas";
import { Database } from "@/db";
import { draft, post } from "@/db/schema";
import {
  findUserPublishUsage,
  PlanService,
  PUBLISH_LIMITS,
  PUBLISH_MAX_BYTES,
} from "@/services/plan";
import { PostHogService } from "@/services/posthog";

export const getMe = Effect.gen(function* () {
  const user = yield* CurrentUser;

  return {
    id: user.id,
    address: user.address,
    plan: user.plan,
  };
});

const toDailyLimit = (
  limit: number,
  usage: { readonly used: number; readonly resetsAt: Date | null },
) => ({
  limit,
  used: usage.used,
  resetsAt:
    usage.resetsAt === null ? null : DateTime.fromDateUnsafe(usage.resetsAt),
});

export const getLimits = Effect.gen(function* () {
  const user = yield* CurrentUser;
  const db = yield* Database;
  const now = new Date();

  const limit = PUBLISH_LIMITS[user.plan];
  const publish = yield* findUserPublishUsage(db, {
    userId: user.id,
    now,
    limit,
  });

  return {
    publish: toDailyLimit(limit, publish),
    publishMaxBytes: PUBLISH_MAX_BYTES[user.plan],
  };
});

export const refreshPlan = Effect.gen(function* () {
  const user = yield* CurrentUser;
  const plans = yield* PlanService;

  const plan = yield* plans.checkUserPlan(user.id).pipe(
    Effect.tapError((error) =>
      Effect.logWarning("Failed to refresh the user plan", { cause: error }),
    ),
    Effect.mapError(
      () =>
        new InternalServerError({
          message: "Failed to check your wallet, please try again.",
        }),
    ),
  );

  return { plan };
});

export const listMyPosts = (query: typeof MyPostListQuery.Type) =>
  Effect.gen(function* () {
    const user = yield* CurrentUser;
    const db = yield* Database;

    const list = yield* findPostList(eq(post.userId, user.id), query);
    const postIds = list.results.map((item) => item.id);

    const workingDrafts =
      postIds.length === 0
        ? []
        : yield* db
            .select({ postId: draft.postId })
            .from(draft)
            .where(
              and(eq(draft.userId, user.id), inArray(draft.postId, postIds)),
            )
            .pipe(Effect.orDie);

    const draftPostIds = new Set(
      workingDrafts
        .map((row) => row.postId)
        .filter((id): id is string => id !== null),
    );

    return {
      ...list,
      results: list.results.map((item) => ({
        ...item,
        hasDraft: draftPostIds.has(item.id),
      })),
    };
  });

export const editPost = (postId: string) =>
  Effect.gen(function* () {
    const user = yield* CurrentUser;
    const db = yield* Database;
    const posthog = yield* PostHogService;

    const [foundPost] = yield* db
      .select()
      .from(post)
      .where(and(eq(post.id, postId), eq(post.userId, user.id)))
      .limit(1)
      .pipe(Effect.orDie);

    if (!foundPost) {
      return yield* new NotFound({ message: "Post not found" });
    }

    const postHidden = foundPost.hiddenAt !== null;

    const findWorkingDraft = () =>
      db
        .select()
        .from(draft)
        .where(and(eq(draft.id, postId), eq(draft.userId, user.id)))
        .limit(1)
        .pipe(
          Effect.orDie,
          Effect.map((rows) => rows[0]),
        );

    const existingDraft = yield* findWorkingDraft();

    if (existingDraft) {
      return toDraft(existingDraft, postHidden);
    }

    // Re-check for a concurrently created working draft if a quota check fails
    // (e.g. at 99 drafts when two edit requests race to create the 100th).
    const quotaError = yield* Effect.gen(function* () {
      yield* checkDraftCountLimit(user.id);
      yield* checkDraftContentTotal({
        userId: user.id,
        content: foundPost.content,
      });
    }).pipe(
      Effect.as(undefined),
      Effect.catch((error) => Effect.succeed(error)),
    );

    if (quotaError !== undefined) {
      const racedDraft = yield* findWorkingDraft();

      if (racedDraft) {
        return toDraft(racedDraft, postHidden);
      }

      return yield* quotaError;
    }

    const [inserted] = yield* db
      .insert(draft)
      .values({
        id: foundPost.id,
        postId: foundPost.id,
        // Seed a fresh random generation space so a recreated working draft
        // (after discarding a FAILED edit) never collides with a dead-lettered
        // queue job from the discarded draft.
        publishGeneration: randomInt(1, 1_000_000_000),
        title: foundPost.title,
        content: foundPost.content,
        metaTitle: foundPost.metaTitle,
        metaDescription: foundPost.metaDescription,
        coverImage: foundPost.coverImage,
        tags: foundPost.tags === null ? [] : [...foundPost.tags],
        canonicalUri: foundPost.canonicalUri,
        contentWarning: foundPost.contentWarning,
        userId: user.id,
      })
      .onConflictDoNothing()
      .returning()
      .pipe(Effect.orDie);

    if (!inserted) {
      // A concurrent edit request created the working draft first.
      const concurrentDraft = yield* findWorkingDraft();

      if (concurrentDraft) {
        return toDraft(concurrentDraft, postHidden);
      }

      return yield* new NotFound({ message: "Post not found" });
    }

    yield* posthog.capture({
      distinctId: user.id,
      event: "post edit started",
      properties: { postId: foundPost.id },
    });

    return toDraft(inserted, postHidden);
  });

export const updatePostVisibility = (
  postId: string,
  payload: typeof PostVisibilityPayload.Type,
) =>
  Effect.gen(function* () {
    const user = yield* CurrentUser;
    const db = yield* Database;
    const posthog = yield* PostHogService;

    const [updated] = yield* db
      .update(post)
      .set({ hiddenAt: payload.hidden ? new Date() : null })
      .where(and(eq(post.id, postId), eq(post.userId, user.id)))
      .returning({ id: post.id, hiddenAt: post.hiddenAt })
      .pipe(Effect.orDie);

    if (!updated) {
      return yield* new NotFound({ message: "Post not found" });
    }

    yield* posthog.capture({
      distinctId: user.id,
      event: payload.hidden ? "post hidden" : "post shown",
      properties: { postId },
    });

    return {
      id: updated.id,
      hiddenAt:
        updated.hiddenAt === null
          ? null
          : DateTime.fromDateUnsafe(updated.hiddenAt),
    };
  });

export const MeHandlersLayer = HttpApiBuilder.group(
  SigleApi,
  "me",
  (handlers) =>
    handlers
      .handle("get", () => getMe)
      .handle("limits", () => getLimits)
      .handle("refreshPlan", () => refreshPlan)
      .handle("listPosts", ({ query }) => listMyPosts(query))
      .handle("updatePostVisibility", ({ params, payload }) =>
        updatePostVisibility(params.postId, payload),
      )
      .handle("editPost", ({ params }) => editPost(params.postId)),
);

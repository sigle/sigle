import { describe, expect, it } from "@effect/vitest";
import { eq } from "drizzle-orm";
import { Effect, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import {
  Draft,
  DRAFT_COUNT_LIMIT,
  DraftListResponse,
} from "@/api/groups/drafts";
import { MyPostListResponse } from "@/api/groups/me";
import { PostListResponse } from "@/api/groups/posts";
import { Database } from "@/db";
import { post } from "@/db/schema";
import {
  createAuthenticatedClient,
  createTestDraft,
  createTestPost,
  createTestSiwsCredentials,
} from "@/test/helpers";
import { makeTestServerLayer } from "@/test/server";

const PlanBody = Schema.Struct({ plan: Schema.String });

const MessageBody = Schema.Struct({ message: Schema.String });

describe("pOST /api/me/plan/refresh", () => {
  it.effect("activates pro for eligible wallets only", () => {
    const { address: proAddress } = createTestSiwsCredentials();

    return Effect.gen(function* () {
      const { client: proClient } = yield* createAuthenticatedClient({
        address: proAddress,
      });

      const { client: freeClient } = yield* createAuthenticatedClient();

      const getPlan = (client: typeof proClient) =>
        client.get("/api/me").pipe(
          Effect.flatMap(HttpClientResponse.schemaBodyJson(PlanBody)),
          Effect.map((body) => body.plan),
        );

      const before = yield* getPlan(proClient);
      const proResponse = yield* proClient.post("/api/me/plan/refresh");
      const freeResponse = yield* freeClient.post("/api/me/plan/refresh");

      expect({
        before,
        pro: [
          proResponse.status,
          yield* HttpClientResponse.schemaBodyJson(PlanBody)(proResponse),
        ],
        free: [
          freeResponse.status,
          yield* HttpClientResponse.schemaBodyJson(PlanBody)(freeResponse),
        ],
        after: [yield* getPlan(proClient), yield* getPlan(freeClient)],
      }).toStrictEqual({
        before: "free",
        pro: [200, { plan: "pro" }],
        free: [200, { plan: "free" }],
        after: ["pro", "free"],
      });
    }).pipe(
      Effect.provide(makeTestServerLayer({ PRO_ADDRESSES: [proAddress] })),
    );
  });

  it.effect(
    "fails instead of reporting free when the Stacks API is unreachable",
    () =>
      Effect.gen(function* () {
        const { client } = yield* createAuthenticatedClient();

        const response = yield* client.post("/api/me/plan/refresh");

        expect({
          status: response.status,
          body: yield* HttpClientResponse.schemaBodyJson(MessageBody)(response),
        }).toStrictEqual({
          status: 500,
          body: { message: "Failed to check your wallet, please try again." },
        });
      }).pipe(
        Effect.provide(
          makeTestServerLayer({
            STACKS_ENV: "mainnet",
            STACKS_API_URL: "http://127.0.0.1:9",
          }),
        ),
      ),
  );
});

describe("pUT /api/me/posts/:postId/visibility", () => {
  it.effect("hides a post from Sigle until its author shows it again", () =>
    Effect.gen(function* () {
      const anonymous = yield* HttpClient.HttpClient;
      const author = yield* createAuthenticatedClient();
      const other = yield* createAuthenticatedClient();

      yield* createTestPost({
        id: "hidden-post",
        userId: author.userId,
        title: "hidden",
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, 1)),
      });
      yield* createTestPost({
        id: "shown-post",
        userId: author.userId,
        title: "shown",
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0)),
      });

      const setHidden = (client: HttpClient.HttpClient, hidden: boolean) =>
        client
          .execute(
            HttpClientRequest.put("/api/me/posts/hidden-post/visibility").pipe(
              HttpClientRequest.bodyJsonUnsafe({ hidden }),
            ),
          )
          .pipe(Effect.map((response) => response.status));

      const publicList = anonymous
        .get(`/api/posts?author=${author.address}`)
        .pipe(
          Effect.flatMap(HttpClientResponse.schemaBodyJson(PostListResponse)),
          Effect.map((body) => ({
            titles: body.results.map((item) => item.title),
            total: body.total,
          })),
        );

      const postStatus = (client: HttpClient.HttpClient) =>
        client
          .get("/api/posts/hidden-post")
          .pipe(Effect.map((response) => response.status));

      const myPosts = author.client.get("/api/me/posts").pipe(
        Effect.flatMap(HttpClientResponse.schemaBodyJson(MyPostListResponse)),
        Effect.map((body) =>
          body.results.map((item) => ({
            title: item.title,
            hidden: item.hiddenAt !== null,
          })),
        ),
      );

      const hiddenByOther = yield* setHidden(other.client, true);
      const hide = yield* setHidden(author.client, true);

      const hidden = {
        list: yield* publicList,
        post: yield* postStatus(anonymous),
        postForAuthor: yield* postStatus(author.client),
        mine: yield* myPosts,
      };

      const show = yield* setHidden(author.client, false);

      const shown = {
        list: yield* publicList,
        post: yield* postStatus(anonymous),
        mine: yield* myPosts,
      };

      expect({ hiddenByOther, hide, hidden, show, shown }).toStrictEqual({
        hiddenByOther: 404,
        hide: 200,
        hidden: {
          list: { titles: ["shown"], total: 1 },
          post: 404,
          postForAuthor: 404,
          mine: [
            { title: "hidden", hidden: true },
            { title: "shown", hidden: false },
          ],
        },
        show: 200,
        shown: {
          list: { titles: ["hidden", "shown"], total: 2 },
          post: 200,
          mine: [
            { title: "hidden", hidden: false },
            { title: "shown", hidden: false },
          ],
        },
      });
    }).pipe(Effect.provide(makeTestServerLayer())),
  );
});

describe("pOST /api/me/posts/:postId/edit", () => {
  it.effect(
    "creates a working draft idempotently, reflects hasDraft/postId, and discards without affecting the post",
    () =>
      Effect.gen(function* () {
        const db = yield* Database;
        const author = yield* createAuthenticatedClient();
        const other = yield* createAuthenticatedClient();

        yield* createTestPost({
          id: "post-to-edit",
          draftId: "post-to-edit",
          userId: author.userId,
          title: "Original Title",
          content: "Original body",
          tags: ["bitcoin"],
          contentWarning: "SPOILER",
        });

        const byOther = yield* other.client.post(
          "/api/me/posts/post-to-edit/edit",
        );
        const missing = yield* author.client.post("/api/me/posts/missing/edit");

        const firstEdit = yield* author.client.post(
          "/api/me/posts/post-to-edit/edit",
        );
        const firstBody =
          yield* HttpClientResponse.schemaBodyJson(Draft)(firstEdit);

        // Save an unpublished edit to the working draft.
        yield* author.client.execute(
          HttpClientRequest.patch("/api/drafts/post-to-edit").pipe(
            HttpClientRequest.bodyJsonUnsafe({ title: "Edited Title" }),
          ),
        );

        // Calling edit again returns the existing working draft without
        // clobbering the unsaved edits.
        const secondEdit = yield* author.client.post(
          "/api/me/posts/post-to-edit/edit",
        );
        const secondBody =
          yield* HttpClientResponse.schemaBodyJson(Draft)(secondEdit);

        const myPostsWhileEditing = yield* author.client
          .get("/api/me/posts")
          .pipe(
            Effect.flatMap(
              HttpClientResponse.schemaBodyJson(MyPostListResponse),
            ),
          );

        const draftsWhileEditing = yield* author.client
          .get("/api/drafts")
          .pipe(
            Effect.flatMap(
              HttpClientResponse.schemaBodyJson(DraftListResponse),
            ),
          );

        // Discard unpublished changes via DELETE /api/drafts/:draftId.
        const discardRes = yield* author.client.execute(
          HttpClientRequest.delete("/api/drafts/post-to-edit"),
        );

        const myPostsAfterDiscard = yield* author.client
          .get("/api/me/posts")
          .pipe(
            Effect.flatMap(
              HttpClientResponse.schemaBodyJson(MyPostListResponse),
            ),
          );

        const [storedPost] = yield* db
          .select({ title: post.title, content: post.content })
          .from(post)
          .where(eq(post.id, "post-to-edit"));

        expect({
          byOther: byOther.status,
          missing: missing.status,
          firstStatus: firstEdit.status,
          firstDraft: {
            id: firstBody.id,
            postId: firstBody.postId,
            postHidden: firstBody.postHidden,
            title: firstBody.title,
            content: firstBody.content,
            tags: firstBody.tags,
            contentWarning: firstBody.contentWarning,
          },
          secondStatus: secondEdit.status,
          secondTitle: secondBody.title,
          hasDraftWhileEditing: myPostsWhileEditing.results[0]?.hasDraft,
          draftListPostId: draftsWhileEditing.results[0]?.postId,
          discardStatus: discardRes.status,
          hasDraftAfterDiscard: myPostsAfterDiscard.results[0]?.hasDraft,
          storedPost,
        }).toStrictEqual({
          byOther: 404,
          missing: 404,
          firstStatus: 200,
          firstDraft: {
            id: "post-to-edit",
            postId: "post-to-edit",
            postHidden: false,
            title: "Original Title",
            content: "Original body",
            tags: ["bitcoin"],
            contentWarning: "SPOILER",
          },
          secondStatus: 200,
          secondTitle: "Edited Title",
          hasDraftWhileEditing: true,
          draftListPostId: "post-to-edit",
          discardStatus: 204,
          hasDraftAfterDiscard: false,
          storedPost: {
            title: "Original Title",
            content: "Original body",
          },
        });
      }).pipe(Effect.provide(makeTestServerLayer())),
  );

  it.effect(
    "works for hidden posts (reporting postHidden: true) and enforces draft count limits",
    () =>
      Effect.gen(function* () {
        const db = yield* Database;
        const author = yield* createAuthenticatedClient();

        yield* createTestPost({
          id: "hidden-edit-post",
          userId: author.userId,
          title: "Hidden Story",
        });
        yield* db
          .update(post)
          .set({ hiddenAt: new Date() })
          .where(eq(post.id, "hidden-edit-post"));

        const hiddenEdit = yield* author.client.post(
          "/api/me/posts/hidden-edit-post/edit",
        );
        const hiddenDraft =
          yield* HttpClientResponse.schemaBodyJson(Draft)(hiddenEdit);

        const draftsResponse = yield* author.client.get("/api/drafts");
        const draftsBody =
          yield* HttpClientResponse.schemaBodyJson(DraftListResponse)(
            draftsResponse,
          );
        const listedHiddenDraft = draftsBody.results.find(
          (item) => item.id === "hidden-edit-post",
        );

        // Fill the remaining draft slots so another edit hits DRAFT_COUNT_LIMIT.
        yield* Effect.forEach(
          Array.from({ length: DRAFT_COUNT_LIMIT - 1 }),
          () => createTestDraft({ userId: author.userId }),
          { concurrency: 1 },
        );

        yield* createTestPost({
          id: "over-limit-post",
          userId: author.userId,
        });

        const overLimit = yield* author.client.post(
          "/api/me/posts/over-limit-post/edit",
        );

        expect({
          hiddenStatus: hiddenEdit.status,
          postHidden: hiddenDraft.postHidden,
          listedPostHidden: listedHiddenDraft?.postHidden,
          overLimitStatus: overLimit.status,
        }).toStrictEqual({
          hiddenStatus: 200,
          postHidden: true,
          listedPostHidden: true,
          overLimitStatus: 403,
        });
      }).pipe(Effect.provide(makeTestServerLayer())),
  );
});

describe("gET /api/me/limits", () => {
  it.effect(
    "reports when the next publish is allowed over a lowered limit",
    () =>
      Effect.gen(function* () {
        const { client, userId } = yield* createAuthenticatedClient();

        const hoursAgo = (hours: number) =>
          new Date(Date.now() - hours * 60 * 60 * 1000);

        // 3 publishes against the Free limit of 1, as after the limit went
        // down: the next publish is allowed once all 3 have left the window,
        // in 23 hours, not when the oldest does.
        yield* Effect.forEach(
          [3, 2, 1],
          (hours) =>
            createTestPost({
              userId,
              draftId: `published-${hours}`,
              createdAt: hoursAgo(hours),
            }),
          { concurrency: 1 },
        );

        const limits = yield* client
          .get("/api/me/limits")
          .pipe(Effect.flatMap((response) => response.json));

        const inMillis = 23 * 60 * 60 * 1000;

        expect(limits).toStrictEqual({
          publishMaxBytes: 256 * 1024,
          publish: {
            limit: 1,
            used: 3,
            resetsAt: expect.toSatisfy(
              (resetsAt: string) =>
                Math.abs(
                  new Date(resetsAt).getTime() - (Date.now() + inMillis),
                ) < 60_000,
            ),
          },
        });
      }).pipe(Effect.provide(makeTestServerLayer())),
  );
});

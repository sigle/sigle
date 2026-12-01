import { defineRelations } from "drizzle-orm";
import * as schema from "@/db/schema";

export const relations = defineRelations(schema, (r) => ({
  user: {
    sessions: r.many.session(),
    accounts: r.many.account(),
    walletAddresses: r.many.walletAddress(),
    drafts: r.many.draft(),
    posts: r.many.post(),
    postRevisions: r.many.postRevision(),
  },
  session: {
    user: r.one.user({
      from: r.session.userId,
      to: r.user.id,
    }),
  },
  account: {
    user: r.one.user({
      from: r.account.userId,
      to: r.user.id,
    }),
  },
  walletAddress: {
    user: r.one.user({
      from: r.walletAddress.userId,
      to: r.user.id,
    }),
  },
  draft: {
    user: r.one.user({
      from: r.draft.userId,
      to: r.user.id,
    }),
    post: r.one.post({
      from: r.draft.postId,
      to: r.post.id,
    }),
  },
  post: {
    user: r.one.user({
      from: r.post.userId,
      to: r.user.id,
    }),
    revisions: r.many.postRevision(),
    ots: r.many.postOts(),
  },
  postRevision: {
    post: r.one.post({
      from: r.postRevision.postId,
      to: r.post.id,
    }),
    user: r.one.user({
      from: r.postRevision.userId,
      to: r.user.id,
    }),
    ots: r.one.postOts({
      from: r.postRevision.id,
      to: r.postOts.revisionId,
    }),
  },
  postOts: {
    revision: r.one.postRevision({
      from: r.postOts.revisionId,
      to: r.postRevision.id,
    }),
    post: r.one.post({
      from: r.postOts.postId,
      to: r.post.id,
    }),
  },
}));

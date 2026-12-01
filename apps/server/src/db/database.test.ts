import { describe, expect, it } from "@effect/vitest";
import { eq } from "drizzle-orm";
import { Data, Effect, Result } from "effect";
import { SqlClient } from "effect/sql";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AuthDatabase, Database } from "@/db";
import { account, post, session, user, verification } from "@/db/schema";
import { createTestPost, createTestUser } from "@/test/helpers";
import { TestDatabaseLayer } from "@/test/layer";

class RollbackTestError extends Data.TaggedError("RollbackTestError") {}

describe("database", () => {
  it.layer(TestDatabaseLayer)((it) => {
    it.effect("user: creates, reads, updates and deletes", () =>
      Effect.gen(function* () {
        const db = yield* Database;

        const created = yield* createTestUser({ name: "Ada" });

        const [found] = yield* db
          .select()
          .from(user)
          .where(eq(user.id, created.id));

        expect({
          id: found.id,
          name: found.name,
          flag: found.flag,
          emailVerified: found.emailVerified,
        }).toStrictEqual({
          id: created.id,
          name: "Ada",
          flag: "NONE",
          emailVerified: false,
        });

        const [updated] = yield* db
          .update(user)
          .set({
            flag: "VERIFIED",
            lastLoginAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(user.id, created.id))
          .returning();

        expect({
          flag: updated.flag,
          lastLoginAt: updated.lastLoginAt,
        }).toStrictEqual({
          flag: "VERIFIED",
          lastLoginAt: expect.any(Date),
        });

        yield* db.delete(user).where(eq(user.id, created.id));

        const remaining = yield* db
          .select()
          .from(user)
          .where(eq(user.id, created.id));

        expect(remaining).toStrictEqual([]);
      }),
    );

    it.effect("auth: sessions, accounts and verifications", () =>
      Effect.gen(function* () {
        const db = yield* Database;

        const created = yield* createTestUser();
        const sessionId = crypto.randomUUID();
        const accountId = crypto.randomUUID();
        const verificationId = crypto.randomUUID();
        const expiresAt = new Date(Date.now() + 60_000);

        yield* db.insert(session).values({
          id: sessionId,
          userId: created.id,
          token: crypto.randomUUID(),
          expiresAt,
        });
        yield* db.insert(account).values({
          id: accountId,
          userId: created.id,
          accountId: "SP123",
          providerId: "stacks",
        });
        yield* db.insert(verification).values({
          id: verificationId,
          identifier: `email:${created.id}`,
          value: "code",
          expiresAt,
        });

        const [foundSession] = yield* db
          .select()
          .from(session)
          .where(eq(session.id, sessionId));

        const [foundVerification] = yield* db
          .select()
          .from(verification)
          .where(eq(verification.id, verificationId));

        expect({
          sessionUserId: foundSession.userId,
          verificationIdentifier: foundVerification.identifier,
        }).toStrictEqual({
          sessionUserId: created.id,
          verificationIdentifier: `email:${created.id}`,
        });

        const userWithAuth = yield* db.query.user.findFirst({
          where: { id: created.id },
          with: { sessions: true, accounts: true },
        });

        expect({
          sessions: userWithAuth?.sessions.map((row) => row.id),
          accounts: userWithAuth?.accounts.map((row) => row.id),
        }).toStrictEqual({
          sessions: [sessionId],
          accounts: [accountId],
        });

        yield* db.delete(user).where(eq(user.id, created.id));

        const remainingSessions = yield* db
          .select()
          .from(session)
          .where(eq(session.userId, created.id));

        const remainingAccounts = yield* db
          .select()
          .from(account)
          .where(eq(account.userId, created.id));

        expect({
          sessions: remainingSessions,
          accounts: remainingAccounts,
        }).toStrictEqual({ sessions: [], accounts: [] });
      }),
    );

    // better-auth reads through the promise-based auth database, which runs
    // its queries on the Effect database's connection.
    it.effect("auth database: reads Effect writes with decoded values", () =>
      Effect.gen(function* () {
        const db = yield* Database;
        const authDb = yield* AuthDatabase;

        const created = yield* createTestUser();
        const expiresAt = new Date("2027-01-02T03:04:05.678Z");

        yield* db.insert(session).values({
          id: crypto.randomUUID(),
          userId: created.id,
          token: crypto.randomUUID(),
          expiresAt,
        });

        const [found] = yield* Effect.promise(() =>
          authDb
            .select({
              expiresAt: session.expiresAt,
              emailVerified: user.emailVerified,
            })
            .from(session)
            .innerJoin(user, eq(user.id, session.userId))
            .where(eq(session.userId, created.id)),
        );

        expect(found).toStrictEqual({ expiresAt, emailVerified: false });
      }),
    );

    it.effect("transactions: commits and rolls back", () =>
      Effect.gen(function* () {
        const db = yield* Database;
        const rollbackId = crypto.randomUUID();

        const committed = yield* db.transaction((tx) =>
          tx
            .insert(user)
            .values({
              id: crypto.randomUUID(),
              email: `${crypto.randomUUID()}@test.sigle.io`,
            })
            .returning(),
        );

        const rolledBack = yield* db
          .transaction((tx) =>
            Effect.gen(function* () {
              yield* tx.insert(user).values({
                id: rollbackId,
                email: `${rollbackId}@test.sigle.io`,
              });

              return yield* new RollbackTestError();
            }),
          )
          .pipe(Effect.result);

        expect(Result.isFailure(rolledBack)).toBe(true);

        const rolledBackUsers = yield* db
          .select()
          .from(user)
          .where(eq(user.id, rollbackId));

        expect({
          committedId: committed[0].id,
          rolledBackUsers,
        }).toStrictEqual({
          committedId: committed[0].id,
          rolledBackUsers: [],
        });
      }),
    );

    it.effect("post: creates and queries posts and exposes SqlClient", () =>
      Effect.gen(function* () {
        const db = yield* Database;
        const sql = yield* SqlClient.SqlClient;

        const createdUser = yield* createTestUser();

        const createdPost = yield* createTestPost({
          id: "arweave-tx-1",
          draftId: "draft-1",
          userId: createdUser.id,
          title: "Published Post",
          signature: "sig-1",
        });

        const [foundPost] = yield* db
          .select()
          .from(post)
          .where(eq(post.draftId, "draft-1"));

        expect({
          id: foundPost.id,
          draftId: foundPost.draftId,
          arweaveTxId: foundPost.arweaveTxId,
          arweaveBlockHeight: foundPost.arweaveBlockHeight,
          title: foundPost.title,
          signature: foundPost.signature,
          userId: foundPost.userId,
        }).toStrictEqual({
          id: createdPost.id,
          draftId: "draft-1",
          arweaveTxId: "arweave-tx-1",
          arweaveBlockHeight: null,
          title: "Published Post",
          signature: "sig-1",
          userId: createdUser.id,
        });

        const rows = yield* sql<{ id: string }>`
          SELECT id FROM post WHERE id = ${createdPost.id}
        `;

        expect(rows.map((row) => row.id)).toStrictEqual(["arweave-tx-1"]);
      }),
    );
  });

  it("add_post_revisions migration backfills existing posts and post_ots rows", () => {
    const drizzleDir = join(import.meta.dirname, "../../drizzle");
    const targetMigration = "20261201095607_add_post_revisions";
    const migrationDirs = readdirSync(drizzleDir)
      .filter((entry) => /^\d+_/.test(entry))
      .sort();

    const targetIndex = migrationDirs.indexOf(targetMigration);
    expect(targetIndex).toBeGreaterThan(0);

    const runMigration = (sqlite: DatabaseSync, folder: string) => {
      const sqlText = readFileSync(
        join(drizzleDir, folder, "migration.sql"),
        "utf8",
      );

      for (const statement of sqlText.split("--> statement-breakpoint")) {
        const trimmed = statement.trim();

        if (trimmed.length > 0) {
          sqlite.exec(trimmed);
        }
      }
    };

    const sqlite = new DatabaseSync(":memory:");

    try {
      sqlite.exec("PRAGMA foreign_keys = ON;");

      for (const folder of migrationDirs.slice(0, targetIndex)) {
        runMigration(sqlite, folder);
      }

      const now = Date.now();
      sqlite
        .prepare(
          "INSERT INTO user (id, name, email, email_verified, flag, plan, created_at, updated_at) VALUES (?, ?, ?, 0, 'NONE', 'free', ?, ?)",
        )
        .run("user-1", "Ada", "ada@test.sigle.io", now, now);

      sqlite
        .prepare(
          "INSERT INTO post (id, draft_id, version, arweave_tx_id, arweave_block_height, metadata_uri, title, content, excerpt, signature, created_at, updated_at, user_id) VALUES (?, ?, '1.0.0', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          "post-draft",
          "post-draft",
          "ar-tx-1",
          1_500_000,
          "ar://ar-tx-1",
          "Draft Post",
          "Body",
          "Body",
          "sig-1",
          now,
          now,
          "user-1",
        );

      sqlite
        .prepare(
          "INSERT INTO post (id, draft_id, version, arweave_tx_id, metadata_uri, title, content, excerpt, signature, created_at, updated_at, user_id) VALUES (?, NULL, '1.0.0', ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          "post-external",
          "ar-tx-2",
          "ar://ar-tx-2",
          "External Post",
          "Body",
          "Body",
          "sig-2",
          now,
          now,
          "user-1",
        );

      sqlite
        .prepare(
          "INSERT INTO post_ots (post_id, status, content_hash, ots_tx_id, bitcoin_block_height, created_at, updated_at) VALUES (?, 'UPGRADED', ?, 'ots-tx-1', 800000, ?, ?)",
        )
        .run("post-draft", "b".repeat(64), now, now);

      runMigration(sqlite, targetMigration);

      const revisions = sqlite
        .prepare(
          "SELECT id, post_id, revision, arweave_tx_id, arweave_block_height, signature, content_hash, from_draft FROM post_revision ORDER BY post_id",
        )
        .all()
        .map((row) => ({ ...row }));

      const otsRows = sqlite
        .prepare(
          "SELECT revision_id, post_id, status, content_hash, ots_tx_id, bitcoin_block_height FROM post_ots",
        )
        .all()
        .map((row) => ({ ...row }));

      const fkViolations = sqlite.prepare("PRAGMA foreign_key_check").all();

      expect({ revisions, otsRows, fkViolations }).toStrictEqual({
        revisions: [
          {
            id: "post-draft:r1",
            post_id: "post-draft",
            revision: 1,
            arweave_tx_id: "ar-tx-1",
            arweave_block_height: 1_500_000,
            signature: "sig-1",
            content_hash: "b".repeat(64),
            from_draft: 1,
          },
          {
            id: "post-external:r1",
            post_id: "post-external",
            revision: 1,
            arweave_tx_id: "ar-tx-2",
            arweave_block_height: null,
            signature: "sig-2",
            content_hash: "",
            from_draft: 0,
          },
        ],
        otsRows: [
          {
            revision_id: "post-draft:r1",
            post_id: "post-draft",
            status: "UPGRADED",
            content_hash: "b".repeat(64),
            ots_tx_id: "ots-tx-1",
            bitcoin_block_height: 800_000,
          },
        ],
        fkViolations: [],
      });
    } finally {
      sqlite.close();
    }
  });
});

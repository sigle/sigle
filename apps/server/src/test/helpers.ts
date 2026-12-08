import type { PostAttributes, SignablePostMetadata } from "@sigle/sdk";
import { createPostSigningData, PostMetadataSchemaId } from "@sigle/sdk";
import { hashMessage } from "@stacks/encryption";
import {
  getAddressFromPrivateKey,
  makeRandomPrivKey,
  signMessageHashRsv,
  signStructuredData,
} from "@stacks/transactions";
import { makeSignature } from "better-auth/crypto";
import { Duration, Effect, Redacted, Schedule } from "effect";
import { Cookies, HttpClient, HttpClientRequest } from "effect/http";
import { createSiwsMessage } from "sign-in-with-stacks";
import { AppConfig } from "@/config";
import { Database } from "@/db";
import {
  draft,
  mediaImage,
  post,
  postOts,
  postRevision,
  profile,
  session,
  user,
  walletAddress,
} from "@/db/schema";
import { SESSION_COOKIE_NAME } from "@/services/auth";

export const createTestUser = (
  overrides: Partial<typeof user.$inferInsert> = {},
) =>
  Effect.gen(function* () {
    const db = yield* Database;
    const id = crypto.randomUUID();

    const [created] = yield* db
      .insert(user)
      .values({
        id,
        name: "Test User",
        email: `${id}@test.sigle.io`,
        ...overrides,
      })
      .returning();

    return created;
  });

export const createTestWalletAddress = (options: {
  readonly id?: string;
  readonly userId: string;
  readonly address: string;
  readonly chainId?: number;
  readonly isPrimary?: boolean;
}) =>
  Effect.gen(function* () {
    const db = yield* Database;

    const [created] = yield* db
      .insert(walletAddress)
      .values({
        id: options.id ?? crypto.randomUUID(),
        userId: options.userId,
        address: options.address,
        chainId: options.chainId ?? STACKS_TESTNET_CHAIN_ID,
        isPrimary: options.isPrimary ?? true,
        createdAt: new Date(),
      })
      .returning();

    return created;
  });

export const createTestDraft = (options: {
  readonly id?: string;
  readonly postId?: string | null;
  readonly userId: string;
  readonly title?: string;
  readonly content?: string;
  readonly arweaveTxId?: string | null;
  readonly txStatus?: (typeof draft.$inferInsert)["txStatus"];
  readonly publishSignature?: string | null;
  readonly publishGeneration?: number;
  readonly createdAt?: Date;
  readonly updatedAt?: Date;
}) =>
  Effect.gen(function* () {
    const db = yield* Database;

    const [created] = yield* db
      .insert(draft)
      .values({
        id: options.id ?? crypto.randomUUID(),
        postId: options.postId ?? null,
        title: options.title ?? "Test Draft",
        content: options.content ?? "Test content",
        arweaveTxId: options.arweaveTxId ?? null,
        txStatus: options.txStatus ?? null,
        publishSignature: options.publishSignature ?? null,
        publishGeneration: options.publishGeneration ?? 0,
        createdAt: options.createdAt,
        updatedAt: options.updatedAt,
        userId: options.userId,
      })
      .returning();

    return created;
  });

export const createTestProfile = (options: {
  readonly address: string;
  readonly displayName?: string;
  readonly description?: string;
  readonly website?: string;
  readonly twitter?: string;
  readonly picture?: string;
  readonly coverPicture?: string;
}) =>
  Effect.gen(function* () {
    const db = yield* Database;
    const now = new Date();

    const [created] = yield* db
      .insert(profile)
      .values({
        address: options.address,
        displayName: options.displayName ?? "Test Profile",
        description: options.description ?? "Test description",
        website: options.website ?? null,
        twitter: options.twitter ?? null,
        picture: options.picture ?? null,
        coverPicture: options.coverPicture ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    return created;
  });

export const createTestMediaImage = (options: {
  readonly id: string;
  readonly status?: "PENDING" | "READY" | "FAILED";
  readonly mimeType?: string | null;
  readonly width?: number | null;
  readonly height?: number | null;
  readonly size?: number | null;
  readonly thumbhash?: string | null;
  readonly updatedAt?: Date;
}) =>
  Effect.gen(function* () {
    const db = yield* Database;

    const [created] = yield* db
      .insert(mediaImage)
      .values({
        id: options.id,
        status: options.status ?? "PENDING",
        mimeType: options.mimeType ?? null,
        width: options.width ?? null,
        height: options.height ?? null,
        size: options.size ?? null,
        thumbhash: options.thumbhash ?? null,
        updatedAt: options.updatedAt,
      })
      .returning();

    return created;
  });

export const createTestPost = (options: {
  readonly id?: string;
  readonly draftId?: string | null;
  readonly currentRevision?: number;
  readonly revisionId?: string;
  readonly userId: string;
  readonly arweaveTxId?: string;
  readonly version?: string;
  readonly arweaveBlockHeight?: number | null;
  readonly metadataUri?: string;
  readonly title?: string;
  readonly content?: string;
  readonly excerpt?: string;
  readonly signature?: string | null;
  readonly contentHash?: string;
  readonly fromDraft?: boolean;
  readonly coverImage?: string | null;
  readonly tags?: Array<string> | null;
  readonly contentWarning?: typeof post.$inferInsert.contentWarning;
  readonly createdAt?: Date;
}) =>
  Effect.gen(function* () {
    const db = yield* Database;
    const id = options.id ?? crypto.randomUUID();
    const arweaveTxId = options.arweaveTxId ?? id;
    const version = options.version ?? "1.0.0";
    const metadataUri = options.metadataUri ?? `ar://${arweaveTxId}`;
    const currentRevision = options.currentRevision ?? 1;

    const [created] = yield* db
      .insert(post)
      .values({
        id,
        draftId: options.draftId ?? null,
        currentRevision,
        version,
        arweaveTxId,
        arweaveBlockHeight: options.arweaveBlockHeight ?? null,
        metadataUri,
        title: options.title ?? "Test Post",
        content: options.content ?? "Test post content",
        excerpt: options.excerpt ?? "Test excerpt",
        signature: options.signature ?? null,
        coverImage: options.coverImage ?? null,
        tags: options.tags ?? null,
        contentWarning: options.contentWarning ?? null,
        createdAt: options.createdAt,
        userId: options.userId,
      })
      .returning();

    yield* db.insert(postRevision).values({
      id: options.revisionId ?? `${id}:r${currentRevision}`,
      postId: id,
      revision: currentRevision,
      version,
      arweaveTxId,
      arweaveBlockHeight: options.arweaveBlockHeight ?? null,
      metadataUri,
      signature: options.signature ?? null,
      contentHash: options.contentHash ?? "a".repeat(64),
      userId: options.userId,
      fromDraft:
        options.fromDraft ??
        (options.draftId !== undefined && options.draftId !== null),
      createdAt: created.createdAt,
    });

    return created;
  });

export const createTestPostRevision = (options: {
  readonly id?: string;
  readonly postId: string;
  readonly revision: number;
  readonly userId: string;
  readonly arweaveTxId: string;
  readonly version?: string;
  readonly arweaveBlockHeight?: number | null;
  readonly metadataUri?: string;
  readonly signature?: string | null;
  readonly contentHash?: string;
  readonly fromDraft?: boolean;
  readonly createdAt?: Date;
}) =>
  Effect.gen(function* () {
    const db = yield* Database;

    const [created] = yield* db
      .insert(postRevision)
      .values({
        id: options.id ?? `${options.postId}:r${options.revision}`,
        postId: options.postId,
        revision: options.revision,
        version: options.version ?? "1.0.0",
        arweaveTxId: options.arweaveTxId,
        arweaveBlockHeight: options.arweaveBlockHeight ?? null,
        metadataUri: options.metadataUri ?? `ar://${options.arweaveTxId}`,
        signature: options.signature ?? null,
        contentHash: options.contentHash ?? "a".repeat(64),
        userId: options.userId,
        fromDraft: options.fromDraft ?? true,
        createdAt: options.createdAt,
      })
      .returning();

    return created;
  });

export const createTestPostOts = (options: {
  readonly revisionId?: string;
  readonly postId: string;
  readonly status?: "PENDING" | "UPGRADED" | "FAILED";
  readonly contentHash?: string;
  readonly pendingProof?: Buffer | null;
  readonly otsTxId?: string | null;
  readonly bitcoinBlockHeight?: number | null;
  readonly bitcoinBlockHash?: string | null;
  readonly bitcoinTimestamp?: Date | null;
  readonly updatedAt?: Date;
}) =>
  Effect.gen(function* () {
    const db = yield* Database;

    const [created] = yield* db
      .insert(postOts)
      .values({
        revisionId: options.revisionId ?? `${options.postId}:r1`,
        postId: options.postId,
        status: options.status ?? "PENDING",
        contentHash: options.contentHash ?? "a".repeat(64),
        pendingProof: options.pendingProof ?? null,
        otsTxId: options.otsTxId ?? null,
        bitcoinBlockHeight: options.bitcoinBlockHeight ?? null,
        bitcoinBlockHash: options.bitcoinBlockHash ?? null,
        bitcoinTimestamp: options.bitcoinTimestamp ?? null,
        updatedAt: options.updatedAt,
      })
      .returning();

    return created;
  });

const STACKS_MAINNET_CHAIN_ID = 1;

const STACKS_TESTNET_CHAIN_ID = 2_147_483_648;

export interface TestSiwsCredentials {
  readonly privateKey: string;
  readonly address: string;
  readonly chainId: number;
}

export const createTestSiwsCredentials = (
  network: "mainnet" | "testnet" = "testnet",
): TestSiwsCredentials => {
  const privateKey = makeRandomPrivKey();

  return {
    privateKey,
    address: getAddressFromPrivateKey(privateKey, network),
    chainId:
      network === "mainnet" ? STACKS_MAINNET_CHAIN_ID : STACKS_TESTNET_CHAIN_ID,
  };
};

export const createTestSiwsMessage = (options: {
  readonly address: string;
  readonly nonce: string;
  readonly chainId: number;
}): string =>
  createSiwsMessage({
    address: options.address,
    chainId: options.chainId,
    domain: "localhost:3000",
    statement: "Sign in to Sigle.",
    nonce: options.nonce,
    uri: "http://localhost:3000",
    version: "1",
  });

export const signTestSiwsMessage = (
  message: string,
  privateKey: string,
): string =>
  signMessageHashRsv({
    messageHash: Buffer.from(hashMessage(message)).toString("hex"),
    privateKey,
  });

export const signTestPostMetadata = <T extends SignablePostMetadata>(
  metadata: T,
  privateKey: string,
): string => {
  const { domain, message } = createPostSigningData(metadata);

  return signStructuredData({
    domain,
    message,
    privateKey,
  });
};

interface TestPostMetadataContent {
  id: string;
  author: string;
  title: string;
  body: string;
  metaTitle?: string;
  metaDescription?: string;
  canonicalUri?: string;
  locale?: string;
  attributes?: PostAttributes;
  coverImage?: { url: string; alt?: string };
  tags?: Array<string>;
}

export const createSignedTestPostMetadata = (options: {
  readonly draftId: string;
  readonly privateKey: string;
  readonly title?: string;
  readonly content?: string;
  readonly tags?: Array<string>;
  readonly metaTitle?: string;
  readonly metaDescription?: string;
  readonly canonicalUri?: string;
  readonly locale?: string;
  readonly attributes?: PostAttributes;
  readonly coverImage?: TestPostMetadataContent["coverImage"];
}) => {
  const content: TestPostMetadataContent = {
    id: options.draftId,
    // The account of the signing wallet.
    author: getAddressFromPrivateKey(options.privateKey, "testnet"),
    title: options.title ?? "Published Title",
    body: options.content ?? "Hello **Arweave** world!",
  };

  if (options.metaTitle !== undefined) {
    content.metaTitle = options.metaTitle;
  }

  if (options.metaDescription !== undefined) {
    content.metaDescription = options.metaDescription;
  }

  if (options.canonicalUri !== undefined) {
    content.canonicalUri = options.canonicalUri;
  }

  if (options.locale !== undefined) {
    content.locale = options.locale;
  }

  if (options.attributes) {
    content.attributes = options.attributes;
  }

  if (options.coverImage) {
    content.coverImage = options.coverImage;
  }

  content.tags = options.tags ?? ["web3", "effect"];

  const metadataWithoutSignature = {
    $schema: PostMetadataSchemaId.LATEST,
    content,
  };

  const signature = signTestPostMetadata(
    metadataWithoutSignature,
    options.privateKey,
  );

  return {
    ...metadataWithoutSignature,
    signature,
  };
};

const TEST_SESSION_DURATION_MILLIS = 7 * 24 * 60 * 60 * 1000;

/**
 * Creates a user with a primary wallet at `address` (a random testnet address
 * by default), a session row and an HTTP client carrying the signed
 * `better-auth` session cookie.
 *
 * This skips the SIWS handshake so protected routes can be tested without
 * signing a message, while still exercising the real session middleware.
 */
export const createAuthenticatedClient = (
  options: {
    userId?: string;
    address?: string;
    plan?: (typeof user.$inferInsert)["plan"];
  } = {},
) =>
  Effect.gen(function* () {
    const db = yield* Database;
    const config = yield* AppConfig;

    const overrides: Parameters<typeof createTestUser>[0] = {};

    if (options.userId !== undefined) {
      overrides.id = options.userId;
    }

    if (options.plan !== undefined) {
      overrides.plan = options.plan;
    }

    const user = yield* createTestUser(overrides);

    const address = options.address ?? createTestSiwsCredentials().address;
    yield* createTestWalletAddress({ userId: user.id, address });

    const token = crypto.randomUUID();
    const now = new Date();

    yield* db.insert(session).values({
      id: crypto.randomUUID(),
      token,
      userId: user.id,
      expiresAt: new Date(now.getTime() + TEST_SESSION_DURATION_MILLIS),
      createdAt: now,
      updatedAt: now,
    });

    const signature = yield* Effect.promise(() =>
      makeSignature(token, Redacted.value(config.AUTH_SECRET)),
    );

    const cookieHeader = Cookies.toCookieHeader(
      Cookies.setUnsafe(
        SESSION_COOKIE_NAME,
        `${token}.${signature}`,
      )(Cookies.empty),
    );

    return {
      client: (yield* HttpClient.HttpClient).pipe(
        HttpClient.mapRequest(
          HttpClientRequest.setHeader("cookie", cookieHeader),
        ),
      ),
      userId: user.id,
      address,
      cookie: cookieHeader,
    };
  });

/**
 * Total time a job keeps retrying before its final failure: the sum of its
 * retry schedule's delays over every attempt, stepped the way
 * `PersistedQueue` replays the schedule from the attempt count.
 */
export const totalRetryWindow = (job: {
  readonly retrySchedule: Schedule.Schedule<unknown, number>;
  readonly maxAttempts: number;
}) =>
  Effect.gen(function* () {
    const step = yield* Schedule.toStep(job.retrySchedule);
    let elapsedMillis = 0;

    for (let attempt = 1; attempt < job.maxAttempts; attempt++) {
      const [, delay] = yield* step(elapsedMillis, attempt);
      elapsedMillis += Duration.toMillis(delay);
    }

    return Duration.millis(elapsedMillis);
  });

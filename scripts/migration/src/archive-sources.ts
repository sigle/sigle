import { Option, Schema } from "effect";
import fs from "node:fs";
import path from "node:path";
import { b58ToStacksAddress, parseGaiaBucketFromAppUrl } from "./address";
import { openZip } from "./zip";

export const PublicStoryListItemSchema = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  title: Schema.optionalKey(Schema.String),
  type: Schema.optionalKey(Schema.String),
  createdAt: Schema.optionalKey(Schema.Number),
  updatedAt: Schema.optionalKey(Schema.Number),
});

export type PublicStoryListItem = typeof PublicStoryListItemSchema.Type;

const PublicStoriesPayloadSchema = Schema.Union([
  Schema.Array(PublicStoryListItemSchema),
  Schema.Struct({
    stories: Schema.Array(PublicStoryListItemSchema),
  }),
]);

export const LegacyStoryRecordSchema = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  title: Schema.optionalKey(Schema.String),
  content: Schema.optionalKey(Schema.Unknown),
  contentVersion: Schema.optionalKey(Schema.String),
  coverImage: Schema.optionalKey(Schema.String),
  type: Schema.optionalKey(Schema.String),
  metaTitle: Schema.optionalKey(Schema.String),
  metaDescription: Schema.optionalKey(Schema.String),
  metaImage: Schema.optionalKey(Schema.String),
  canonicalUrl: Schema.optionalKey(Schema.String),
  createdAt: Schema.optionalKey(Schema.Number),
  updatedAt: Schema.optionalKey(Schema.Number),
  cipherText: Schema.optionalKey(Schema.Unknown),
});

export type LegacyStoryRecord = typeof LegacyStoryRecordSchema.Type;

const AppsRecordSchema = Schema.Record(Schema.String, Schema.Unknown);

const ProfileClaimSchema = Schema.Struct({
  apps: Schema.optionalKey(AppsRecordSchema),
});

const ProfilePayloadSchema = Schema.Struct({
  claim: Schema.optionalKey(ProfileClaimSchema),
});

const ProfileEntrySchema = Schema.Struct({
  decodedToken: Schema.optionalKey(
    Schema.Struct({
      payload: Schema.optionalKey(ProfilePayloadSchema),
    }),
  ),
  payload: Schema.optionalKey(ProfilePayloadSchema),
  claim: Schema.optionalKey(ProfileClaimSchema),
});

const ProfileJsonSchema = Schema.Union([
  Schema.Array(ProfileEntrySchema),
  ProfileEntrySchema,
]);

export const BnsCacheEntrySchema = Schema.Struct({
  address: Schema.String,
  names: Schema.Array(Schema.String),
});

export type BnsCacheEntry = typeof BnsCacheEntrySchema.Type;

const decodePublicStories = Schema.decodeUnknownOption(
  Schema.fromJsonString(PublicStoriesPayloadSchema),
);

const decodeLegacyStory = Schema.decodeUnknownOption(
  Schema.fromJsonString(LegacyStoryRecordSchema),
);

const decodeProfileJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(ProfileJsonSchema),
);

const decodeBnsCacheLine = Schema.decodeUnknownOption(
  Schema.fromJsonString(BnsCacheEntrySchema),
);

/**
 * Decodes a single `<storyId>.json` buffer into a validated legacy story
 * record, returning `null` if the JSON is malformed.
 */
export function parseLegacyStoryJson(
  rawJson: Buffer | null,
): LegacyStoryRecord | null {
  if (!rawJson) {
    return null;
  }

  return Option.getOrNull(decodeLegacyStory(rawJson.toString("utf8")));
}

/**
 * Reads `publicStories.json` from an opened bucket zip and returns its story
 * entries (or an empty array if missing or malformed).
 */
export function readPublicStoriesList(
  rawJson: Buffer | null,
): ReadonlyArray<PublicStoryListItem> {
  if (!rawJson) {
    return [];
  }

  const decoded = decodePublicStories(rawJson.toString("utf8"));

  if (Option.isNone(decoded)) {
    return [];
  }

  return "stories" in decoded.value ? decoded.value.stories : decoded.value;
}

/**
 * Scans `profile_buckets/` zips and returns a map of Gaia app bucket address
 * (`1...`) to the associated Stacks mainnet address(es) (`SP...`/`SM...`).
 */
export function loadProfileBucketMappings(
  profileDir: string,
): Map<string, Set<string>> {
  const bucketToStacks = new Map<string, Set<string>>();

  if (!fs.existsSync(profileDir)) {
    return bucketToStacks;
  }

  for (const file of fs.readdirSync(profileDir)) {
    if (!file.endsWith(".zip")) {
      continue;
    }

    const identityBtc = file.slice(0, -4);
    const stacksAddress = b58ToStacksAddress(identityBtc);

    if (!stacksAddress) {
      continue;
    }

    const zip = openZip(path.join(profileDir, file));

    if (!zip) {
      continue;
    }

    try {
      const raw = zip.readEntry("profile.json");

      if (!raw) {
        continue;
      }

      const decoded = decodeProfileJson(raw.toString("utf8"));

      if (Option.isNone(decoded)) {
        continue;
      }

      const entry =
        "length" in decoded.value ? decoded.value[0] : decoded.value;

      const apps =
        entry?.decodedToken?.payload?.claim?.apps ??
        entry?.payload?.claim?.apps ??
        entry?.claim?.apps;

      if (!apps) {
        continue;
      }

      for (const [origin, hubUrl] of Object.entries(apps)) {
        if (!origin.includes("sigle") || typeof hubUrl !== "string") {
          continue;
        }

        const appBucket = parseGaiaBucketFromAppUrl(hubUrl);

        if (!appBucket) {
          continue;
        }

        let addresses = bucketToStacks.get(appBucket);

        if (!addresses) {
          addresses = new Set<string>();
          bucketToStacks.set(appBucket, addresses);
        }

        addresses.add(stacksAddress);
      }
    } finally {
      zip.close();
    }
  }

  return bucketToStacks;
}

/**
 * Parses a legacy `sigle_export.sql` dump to map legacy `Story.gaiaId` values
 * to their author's Stacks address (`User.stacksAddress`).
 */
export function loadSqlStoryMappings(
  sqlFilePath: string | undefined,
): Map<string, string> {
  const gaiaStoryIdToStacks = new Map<string, string>();

  if (!sqlFilePath || !fs.existsSync(sqlFilePath)) {
    return gaiaStoryIdToStacks;
  }

  const sql = fs.readFileSync(sqlFilePath, "utf8");
  const userIdToStacks = new Map<string, string>();

  for (const match of sql.matchAll(
    /\('([^']+)',\s*'((?:SP|SM|ST)[A-Z0-9]+)',/g,
  )) {
    const userId = match[1];
    const stacksAddress = match[2];

    if (userId && stacksAddress) {
      userIdToStacks.set(userId, stacksAddress);
    }
  }

  const storyStart = sql.indexOf('INSERT INTO "public"."Story"');

  if (storyStart === -1) {
    return gaiaStoryIdToStacks;
  }

  const nextInsert = sql.indexOf(
    'INSERT INTO "public"."Subscription"',
    storyStart,
  );
  const storySection =
    nextInsert > storyStart
      ? sql.slice(storyStart, nextInsert)
      : sql.slice(storyStart);

  for (const match of storySection.matchAll(
    /\('([^']+)',\s*'([^']+)',\s*'([^']+)',/g,
  )) {
    const gaiaId = match[2];
    const userId = match[3];
    const stacksAddress = userId ? userIdToStacks.get(userId) : undefined;

    if (gaiaId && stacksAddress) {
      gaiaStoryIdToStacks.set(gaiaId, stacksAddress);
    }
  }

  return gaiaStoryIdToStacks;
}

/**
 * Loads a JSONL BNS enrichment cache (`{ "address": "SP...", "names": [...] }`)
 * into a map keyed by Stacks address.
 */
export function loadBnsCache(
  cachePath: string | undefined,
): Map<string, Array<string>> {
  const map = new Map<string, Array<string>>();

  if (!cachePath || !fs.existsSync(cachePath)) {
    return map;
  }

  const lines = fs.readFileSync(cachePath, "utf8").split("\n");

  for (const line of lines) {
    const trimmed = line.trim();

    if (!trimmed) {
      continue;
    }

    const decoded = decodeBnsCacheLine(trimmed);

    if (Option.isSome(decoded)) {
      const names = decoded.value.names
        .map((name) => name.trim().toLowerCase())
        .filter(Boolean);
      map.set(decoded.value.address, [...new Set(names)]);
    }
  }

  return map;
}

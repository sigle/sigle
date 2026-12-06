import fs from "node:fs";
import path from "node:path";
import { b58ToStacksAddress, parseGaiaBucketFromAppUrl } from "./address";
import { openZip } from "./zip";

export interface PublicStoryListItem {
  readonly id?: string;
  readonly title?: string;
  readonly type?: string;
  readonly createdAt?: number;
  readonly updatedAt?: number;
}

export interface LegacyStoryRecord {
  readonly id?: string;
  readonly title?: string;
  readonly content?: unknown;
  readonly contentVersion?: string;
  readonly coverImage?: string;
  readonly type?: string;
  readonly metaTitle?: string;
  readonly metaDescription?: string;
  readonly metaImage?: string;
  readonly canonicalUrl?: string;
  readonly createdAt?: number;
  readonly updatedAt?: number;
  readonly cipherText?: unknown;
}

function isRecordObject(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

interface StoriesEnvelope {
  readonly stories?: unknown;
}

interface ProfileEntry {
  readonly decodedToken?: {
    readonly payload?: {
      readonly claim?: {
        readonly apps?: object;
      };
    };
  };
  readonly payload?: {
    readonly claim?: {
      readonly apps?: object;
    };
  };
  readonly claim?: {
    readonly apps?: object;
  };
}

interface BnsCacheRow {
  readonly address?: unknown;
  readonly names?: unknown;
}

/**
 * Reads `publicStories.json` from an opened bucket zip and returns its story
 * entries (or an empty array if missing or malformed).
 */
export function readPublicStoriesList(
  rawJson: Buffer | null,
): Array<PublicStoryListItem> {
  if (!rawJson) {
    return [];
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(rawJson.toString("utf8"));
  } catch {
    return [];
  }

  if (Array.isArray(parsed)) {
    return parsed.filter(isRecordObject) as Array<PublicStoryListItem>;
  }

  if (isRecordObject(parsed) && "stories" in parsed) {
    const envelope = parsed as StoriesEnvelope;

    if (Array.isArray(envelope.stories)) {
      return envelope.stories.filter(
        isRecordObject,
      ) as Array<PublicStoryListItem>;
    }
  }

  return [];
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

      const parsed: unknown = JSON.parse(raw.toString("utf8"));
      const first: unknown = Array.isArray(parsed) ? parsed[0] : parsed;

      if (!isRecordObject(first)) {
        continue;
      }

      const profile = first as ProfileEntry;
      const apps =
        profile.decodedToken?.payload?.claim?.apps ??
        profile.payload?.claim?.apps ??
        profile.claim?.apps;

      if (!isRecordObject(apps)) {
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
    } catch {
      // Skip malformed profile.json entries.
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

export interface BnsCacheEntry {
  readonly address: string;
  readonly names: ReadonlyArray<string>;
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

    try {
      const parsed: unknown = JSON.parse(trimmed);

      if (isRecordObject(parsed)) {
        const row = parsed as BnsCacheRow;

        if (typeof row.address === "string" && Array.isArray(row.names)) {
          const names = row.names
            .filter((name): name is string => typeof name === "string")
            .map((name) => name.trim().toLowerCase())
            .filter(Boolean);
          map.set(row.address, [...new Set(names)]);
        }
      }
    } catch {
      // Ignore partial trailing line from an interrupted run.
    }
  }

  return map;
}

import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import type { LegacyStoryRecord } from "./archive-sources";
import type { ZipArchive, ZipWriteEntry } from "./zip";
import { parseGaiaHubUrl } from "./address";
import {
  loadBnsCache,
  loadProfileBucketMappings,
  loadSqlStoryMappings,
  readPublicStoriesList,
} from "./archive-sources";
import {
  decodeDataImageUri,
  detectImageExtension,
  extractExcerpt,
  hashPhotoFilename,
  htmlToMarkdown,
  LEGACY_IMAGE_SCHEME,
  renderBackupMarkdown,
  slateToMarkdown,
  slugifyFilename,
} from "./converters";
import { createZip, openZip } from "./zip";

const DEFAULT_ARCHIVED_AT = "2025-05-27T00:00:00.000Z";
const MAX_CACHED_ZIPS = 64;

export interface ArchiveStoryManifestEntry {
  readonly id: string;
  readonly title: string;
  readonly excerpt: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly coverImage: string | null;
  readonly imageCount: number;
  readonly contentVersion: "1" | "2";
}

export interface ArchiveBucketManifest {
  readonly bucketId: string;
  readonly archivedAt: string;
  readonly storyCount: number;
  readonly imageCount: number;
  readonly backupSizeBytes: number;
  readonly stories: ReadonlyArray<ArchiveStoryManifestEntry>;
}

export interface ArchiveStoryDocument {
  readonly id: string;
  readonly title: string;
  readonly markdown: string;
  readonly coverImage: string | null;
  readonly images: ReadonlyArray<string>;
  readonly metaTitle: string | null;
  readonly metaDescription: string | null;
  readonly canonicalUri: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly contentVersion: "1" | "2";
}

export interface AddressIndexRecord {
  readonly address: string;
  readonly buckets: ReadonlyArray<string>;
  readonly usernames: ReadonlyArray<string>;
}

export interface UsernameIndexRecord {
  readonly username: string;
  readonly address: string;
  readonly buckets: ReadonlyArray<string>;
}

export interface BuildArchiveOptions {
  readonly profileDir: string;
  readonly publicDir: string;
  readonly outDir: string;
  readonly sqlFile?: string;
  readonly bnsCacheFile?: string;
  readonly archivedAt?: string;
  readonly limit?: number;
  readonly dryRun?: boolean;
}

export interface BuildArchiveSummary {
  readonly bucketsProcessed: number;
  readonly storiesExported: number;
  readonly storiesSkipped: number;
  readonly photosExported: number;
  readonly photosMissing: number;
  readonly addressIndexCount: number;
  readonly usernameIndexCount: number;
}

function normalizeOptionalString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();

  return trimmed.length > 0 ? trimmed : null;
}

function normalizeCanonicalUri(value: unknown): string | null {
  const raw = normalizeOptionalString(value);

  if (!raw) {
    return null;
  }

  try {
    const parsed = new URL(raw);

    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

function normalizeTimestamp(value: unknown, fallbackIso: string) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const date = new Date(value);

    if (!Number.isNaN(date.getTime())) {
      return { iso: date.toISOString(), date };
    }
  }

  const fallbackDate = new Date(fallbackIso);

  return { iso: fallbackDate.toISOString(), date: fallbackDate };
}

class CrossBucketZipCache {
  private readonly cache = new Map<string, ZipArchive | null>();
  private readonly publicDir: string;

  constructor(publicDir: string) {
    this.publicDir = publicDir;
  }

  get(bucketId: string): ZipArchive | null {
    if (this.cache.has(bucketId)) {
      const existing = this.cache.get(bucketId) ?? null;
      // Refresh recency
      this.cache.delete(bucketId);
      this.cache.set(bucketId, existing);

      return existing;
    }

    if (this.cache.size >= MAX_CACHED_ZIPS) {
      const oldestKey = this.cache.keys().next().value;

      if (oldestKey !== undefined) {
        const oldest = this.cache.get(oldestKey);
        oldest?.close();
        this.cache.delete(oldestKey);
      }
    }

    const zipPath = path.join(this.publicDir, `${bucketId}.zip`);
    const archive = fs.existsSync(zipPath) ? openZip(zipPath) : null;
    this.cache.set(bucketId, archive);

    return archive;
  }

  closeAll(): void {
    for (const archive of this.cache.values()) {
      archive?.close();
    }

    this.cache.clear();
  }
}

function readPhotoFromZip(
  archive: ZipArchive,
  relativePath: string,
): Buffer | null {
  const direct = archive.readEntry(relativePath);

  if (direct && direct.length > 0) {
    return direct;
  }

  const trimmed = relativePath.replace(/^\/+/, "");

  if (trimmed !== relativePath) {
    const stripped = archive.readEntry(trimmed);

    if (stripped && stripped.length > 0) {
      return stripped;
    }
  }

  return null;
}

function writeJsonFile(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data));
}

function buildReadmeText(bucketId: string, archivedAt: string): string {
  return [
    "Sigle Legacy Gaia Archive Backup",
    "================================",
    "",
    `Archive ID: ${bucketId}`,
    `Snapshot date: ${archivedAt.slice(0, 10)}`,
    "",
    "Contents:",
    "- posts/   Your public stories converted to Markdown with YAML frontmatter.",
    "- images/  Images referenced by your public stories.",
    "",
    "You can read these files in any Markdown editor or import your posts into",
    "the new Sigle at https://app.sigle.io/dashboard/migration.",
    "",
  ].join("\n");
}

function isSafeStoryId(id: string): boolean {
  return id.length > 0 && id.length <= 128 && /^[A-Za-z0-9_-]+$/.test(id);
}

/**
 * Processes the uncompressed legacy Gaia archives and produces a static,
 * public-only R2 directory tree (`by-address/`, `by-username/`, `buckets/`).
 */
export function buildArchive(
  options: BuildArchiveOptions,
): BuildArchiveSummary {
  const archivedAt = options.archivedAt ?? DEFAULT_ARCHIVED_AT;
  const dryRun = options.dryRun ?? false;

  const profileMappings = loadProfileBucketMappings(options.profileDir);
  const sqlStoryMappings = loadSqlStoryMappings(options.sqlFile);
  const bnsCache = loadBnsCache(options.bnsCacheFile);

  const bucketFiles = fs
    .readdirSync(options.publicDir)
    .filter((file) => file.endsWith(".zip"))
    .sort();

  const crossBucketCache = new CrossBucketZipCache(options.publicDir);

  const addressToBuckets = new Map<string, Map<string, number>>();
  let bucketsProcessed = 0;
  let storiesExported = 0;
  let storiesSkipped = 0;
  let photosExported = 0;
  let photosMissing = 0;

  try {
    for (const file of bucketFiles) {
      if (options.limit !== undefined && bucketsProcessed >= options.limit) {
        break;
      }

      const bucketId = file.slice(0, -4);
      const zip = openZip(path.join(options.publicDir, file));

      if (!zip) {
        continue;
      }

      try {
        const listedStories = readPublicStoriesList(
          zip.readEntry("publicStories.json"),
        );

        if (listedStories.length === 0) {
          continue;
        }

        const bucketPhotos = new Map<string, Buffer>();
        const bucketStories: Array<{
          readonly doc: ArchiveStoryDocument;
          readonly manifestEntry: ArchiveStoryManifestEntry;
          readonly createdDate: Date;
        }> = [];
        const matchedStacksAddresses = new Set<string>(
          profileMappings.get(bucketId) ?? [],
        );

        const seenStoryIds = new Set<string>();

        for (const item of listedStories) {
          const storyId = item.id?.trim();

          if (
            !storyId ||
            !isSafeStoryId(storyId) ||
            seenStoryIds.has(storyId)
          ) {
            storiesSkipped++;
            continue;
          }

          seenStoryIds.add(storyId);

          const fromSql = sqlStoryMappings.get(storyId);

          if (fromSql) {
            matchedStacksAddresses.add(fromSql);
          }

          const rawStory = zip.readEntry(`${storyId}.json`);

          if (!rawStory) {
            storiesSkipped++;
            continue;
          }

          let story: LegacyStoryRecord;

          try {
            const parsed: unknown = JSON.parse(rawStory.toString("utf8"));

            if (typeof parsed !== "object" || parsed === null) {
              storiesSkipped++;
              continue;
            }

            story = parsed;
          } catch {
            storiesSkipped++;
            continue;
          }

          // Strictly skip encrypted or non-public story payloads.
          if (story.cipherText !== undefined || story.type === "private") {
            storiesSkipped++;
            continue;
          }

          const storyPhotoFiles = new Set<string>();

          const resolveImage = (rawUrl: string): string | null => {
            const trimmed = rawUrl.trim();

            if (!trimmed) {
              return null;
            }

            if (trimmed.startsWith("data:image/")) {
              const decoded = decodeDataImageUri(trimmed);

              if (!decoded) {
                photosMissing++;

                return null;
              }

              const photoName = hashPhotoFilename(decoded.buffer, decoded.ext);
              bucketPhotos.set(photoName, decoded.buffer);
              storyPhotoFiles.add(photoName);

              return `${LEGACY_IMAGE_SCHEME}${photoName}`;
            }

            const gaia = parseGaiaHubUrl(trimmed);

            if (gaia) {
              const sourceZip =
                gaia.bucketId === bucketId
                  ? zip
                  : crossBucketCache.get(gaia.bucketId);
              const bytes = sourceZip
                ? readPhotoFromZip(sourceZip, gaia.relativePath)
                : null;

              if (!bytes) {
                photosMissing++;

                return null;
              }

              const ext = detectImageExtension(bytes, gaia.relativePath);
              const photoName = hashPhotoFilename(bytes, ext);
              bucketPhotos.set(photoName, bytes);
              storyPhotoFiles.add(photoName);

              return `${LEGACY_IMAGE_SCHEME}${photoName}`;
            }

            // Preserve external non-Gaia http(s) URLs.
            if (
              trimmed.startsWith("https://") ||
              trimmed.startsWith("http://")
            ) {
              return trimmed;
            }

            return null;
          };

          const coverImage =
            typeof story.coverImage === "string" && story.coverImage.trim()
              ? resolveImage(story.coverImage)
              : null;

          let contentVersion: "1" | "2" = "2";
          let markdown = "";

          if (typeof story.content === "string") {
            contentVersion = "2";
            markdown = htmlToMarkdown(story.content, resolveImage);
          } else if (story.content && typeof story.content === "object") {
            contentVersion = "1";
            markdown = slateToMarkdown(story.content, resolveImage);
          }

          const title = normalizeOptionalString(story.title) ?? "Untitled";
          const created = normalizeTimestamp(
            story.createdAt ?? item.createdAt,
            archivedAt,
          );
          const updated = normalizeTimestamp(
            story.updatedAt ?? item.updatedAt,
            created.iso,
          );

          const doc: ArchiveStoryDocument = {
            id: storyId,
            title,
            markdown,
            coverImage,
            images: [...storyPhotoFiles].sort(),
            metaTitle: normalizeOptionalString(story.metaTitle),
            metaDescription: normalizeOptionalString(story.metaDescription),
            canonicalUri: normalizeCanonicalUri(story.canonicalUrl),
            createdAt: created.iso,
            updatedAt: updated.iso,
            contentVersion,
          };

          const manifestEntry: ArchiveStoryManifestEntry = {
            id: storyId,
            title,
            excerpt: extractExcerpt(markdown),
            createdAt: created.iso,
            updatedAt: updated.iso,
            coverImage,
            imageCount: storyPhotoFiles.size,
            contentVersion,
          };

          bucketStories.push({ doc, manifestEntry, createdDate: created.date });
        }

        if (bucketStories.length === 0) {
          continue;
        }

        // Sort newest-first
        bucketStories.sort(
          (a, b) => b.createdDate.getTime() - a.createdDate.getTime(),
        );

        // Build backup.zip in memory
        const backupEntries: Array<ZipWriteEntry> = [
          {
            name: "README.txt",
            data: Buffer.from(buildReadmeText(bucketId, archivedAt), "utf8"),
          },
        ];

        const usedPostNames = new Set<string>();

        for (const { doc, createdDate } of bucketStories) {
          const datePrefix = doc.createdAt.slice(0, 10);
          const slug = slugifyFilename(doc.title, doc.id);
          let postFilename = `${datePrefix}-${slug}.md`;

          if (usedPostNames.has(postFilename)) {
            postFilename = `${datePrefix}-${slug}-${doc.id.slice(0, 6)}.md`;
          }

          usedPostNames.add(postFilename);

          const coverImageFile = doc.coverImage?.startsWith(LEGACY_IMAGE_SCHEME)
            ? doc.coverImage.slice(LEGACY_IMAGE_SCHEME.length)
            : null;

          const backupMd = renderBackupMarkdown(
            {
              id: doc.id,
              title: doc.title,
              createdAt: doc.createdAt,
              updatedAt: doc.updatedAt,
              coverImageFile,
              metaTitle: doc.metaTitle,
              metaDescription: doc.metaDescription,
              canonicalUri: doc.canonicalUri,
            },
            doc.markdown,
          );

          backupEntries.push({
            name: `posts/${postFilename}`,
            data: Buffer.from(backupMd, "utf8"),
            mtime: createdDate,
          });
        }

        for (const [photoName, bytes] of bucketPhotos.entries()) {
          backupEntries.push({
            name: `images/${photoName}`,
            data: bytes,
          });
        }

        const backupZipBuffer = createZip(backupEntries);

        const manifest: ArchiveBucketManifest = {
          bucketId,
          archivedAt,
          storyCount: bucketStories.length,
          imageCount: bucketPhotos.size,
          backupSizeBytes: backupZipBuffer.length,
          stories: bucketStories.map((entry) => entry.manifestEntry),
        };

        if (!dryRun) {
          const bucketOutDir = path.join(options.outDir, "buckets", bucketId);
          writeJsonFile(path.join(bucketOutDir, "manifest.json"), manifest);

          const storiesDir = path.join(bucketOutDir, "stories");
          fs.mkdirSync(storiesDir, { recursive: true });

          for (const { doc } of bucketStories) {
            fs.writeFileSync(
              path.join(storiesDir, `${doc.id}.json`),
              JSON.stringify(doc),
            );
          }

          if (bucketPhotos.size > 0) {
            const photosDir = path.join(bucketOutDir, "photos");
            fs.mkdirSync(photosDir, { recursive: true });

            for (const [photoName, bytes] of bucketPhotos.entries()) {
              fs.writeFileSync(path.join(photosDir, photoName), bytes);
            }
          }

          fs.writeFileSync(
            path.join(bucketOutDir, "backup.zip"),
            backupZipBuffer,
          );
        }

        for (const address of matchedStacksAddresses) {
          let map = addressToBuckets.get(address);

          if (!map) {
            map = new Map<string, number>();
            addressToBuckets.set(address, map);
          }

          map.set(bucketId, bucketStories.length);
        }

        bucketsProcessed++;
        storiesExported += bucketStories.length;
        photosExported += bucketPhotos.size;
      } finally {
        zip.close();
      }
    }

    // Write `by-address/` and `by-username/` static lookup files
    const usernameToRecord = new Map<
      string,
      { readonly address: string; readonly buckets: Map<string, number> }
    >();

    for (const [address, bucketCounts] of addressToBuckets.entries()) {
      const sortedBuckets = [...bucketCounts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([id]) => id);
      const usernames = bnsCache.get(address) ?? [];

      const addressRecord: AddressIndexRecord = {
        address,
        buckets: sortedBuckets,
        usernames,
      };

      if (!dryRun) {
        writeJsonFile(
          path.join(options.outDir, "by-address", `${address}.json`),
          addressRecord,
        );
      }

      for (const username of usernames) {
        let entry = usernameToRecord.get(username);

        if (!entry) {
          entry = { address, buckets: new Map<string, number>() };
          usernameToRecord.set(username, entry);
        }

        for (const [id, count] of bucketCounts.entries()) {
          entry.buckets.set(id, Math.max(entry.buckets.get(id) ?? 0, count));
        }
      }
    }

    for (const [username, entry] of usernameToRecord.entries()) {
      const sortedBuckets = [...entry.buckets.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([id]) => id);

      const usernameRecord: UsernameIndexRecord = {
        username,
        address: entry.address,
        buckets: sortedBuckets,
      };

      if (!dryRun) {
        writeJsonFile(
          path.join(options.outDir, "by-username", `${username}.json`),
          usernameRecord,
        );
      }
    }

    return {
      bucketsProcessed,
      storiesExported,
      storiesSkipped,
      photosExported,
      photosMissing,
      addressIndexCount: addressToBuckets.size,
      usernameIndexCount: usernameToRecord.size,
    };
  } finally {
    crossBucketCache.closeAll();
  }
}

function main() {
  const { values } = parseArgs({
    options: {
      "profile-dir": { type: "string" },
      "public-dir": { type: "string" },
      "sql-file": { type: "string" },
      "bns-cache": { type: "string" },
      out: { type: "string" },
      limit: { type: "string" },
      "dry-run": { type: "boolean", default: false },
    },
  });

  const profileDir = values["profile-dir"];
  const publicDir = values["public-dir"];
  const outDir = values.out;

  if (!profileDir || !publicDir || !outDir) {
    process.stderr.write(
      "Usage: vpx scripts/migration/src/build-archive.ts --profile-dir <dir> --public-dir <dir> --out <dir> [--sql-file <file>] [--bns-cache <file>] [--limit N] [--dry-run]\n",
    );
    process.exit(1);
  }

  const limit = values.limit ? Number.parseInt(values.limit, 10) : undefined;
  const startedAt = Date.now();
  const summary = buildArchive({
    profileDir,
    publicDir,
    outDir,
    sqlFile: values["sql-file"],
    bnsCacheFile: values["bns-cache"],
    limit,
    dryRun: values["dry-run"],
  });

  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
  process.stdout.write(
    `Archive build finished in ${elapsedSec}s: ${JSON.stringify(summary)}\n`,
  );
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename);

if (isDirectRun) {
  main();
}

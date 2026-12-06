import * as S3 from "@distilled.cloud/s3";
import { Credentials } from "@distilled.cloud/s3/Credentials";
import { Endpoint } from "@distilled.cloud/s3/Endpoint";
import { NodeRuntime } from "@effect/platform-node";
import {
  Config,
  Data,
  Duration,
  Effect,
  Layer,
  Redacted,
  Schedule,
} from "effect";
import { FetchHttpClient } from "effect/http";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";

const CONTENT_TYPES = new Map<string, string>([
  [".json", "application/json; charset=utf-8"],
  [".zip", "application/zip"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
  [".gif", "image/gif"],
  [".avif", "image/avif"],
  [".svg", "image/svg+xml"],
  [".md", "text/markdown; charset=utf-8"],
  [".txt", "text/plain; charset=utf-8"],
]);

export function contentTypeForFile(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();

  return CONTENT_TYPES.get(ext) ?? "application/octet-stream";
}

export interface UploadObjectInput {
  readonly key: string;
  readonly body: Uint8Array;
  readonly contentType: string;
  readonly cacheControl: string;
}

export class ArchiveUploadError extends Data.TaggedError("ArchiveUploadError")<{
  readonly key: string;
  readonly cause: unknown;
}> {}

export interface ArchiveUploader {
  readonly putObject: (
    input: UploadObjectInput,
  ) => Effect.Effect<void, ArchiveUploadError>;
}

const defaultUploadRetry = Schedule.jittered(
  Schedule.min([
    Schedule.exponential(Duration.millis(500)),
    Schedule.spaced(Duration.seconds(15)),
  ]),
);

function collectRelativeFiles(
  rootDir: string,
  currentDir = rootDir,
): Array<string> {
  const results: Array<string> = [];

  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = path.join(currentDir, entry.name);

    if (entry.isDirectory()) {
      results.push(...collectRelativeFiles(rootDir, fullPath));
    } else if (entry.isFile()) {
      const relative = path
        .relative(rootDir, fullPath)
        .split(path.sep)
        .join("/");
      results.push(relative);
    }
  }

  return results.sort();
}

function loadUploadedKeys(stateFile: string | undefined): Set<string> {
  const keys = new Set<string>();

  if (!stateFile || !fs.existsSync(stateFile)) {
    return keys;
  }

  for (const line of fs.readFileSync(stateFile, "utf8").split("\n")) {
    const trimmed = line.trim();

    if (trimmed) {
      keys.add(trimmed);
    }
  }

  return keys;
}

function acquireStateStream(stateFile: string | undefined) {
  if (!stateFile) {
    return Effect.succeed<fs.WriteStream | null>(null);
  }

  return Effect.acquireRelease(
    Effect.sync(() => {
      fs.mkdirSync(path.dirname(path.resolve(stateFile)), { recursive: true });

      return fs.createWriteStream(stateFile, { flags: "a" });
    }),
    (stream) =>
      Effect.callback<void>((resume) => {
        stream.end(() => {
          resume(Effect.void);
        });
      }),
  );
}

export interface UploadArchiveOptions {
  readonly sourceDir: string;
  readonly uploader: ArchiveUploader;
  readonly prefix?: string;
  readonly concurrency: number;
  readonly stateFile?: string;
  readonly dryRun?: boolean;
  readonly retrySchedule?: Schedule.Schedule<unknown, unknown>;
}

export interface UploadArchiveSummary {
  readonly totalFiles: number;
  readonly skipped: number;
  readonly uploaded: number;
  readonly bytesUploaded: number;
}

/**
 * Recursively uploads a staged R2 archive directory with bounded concurrency,
 * automatic retries, content-type detection, and optional resumable state.
 */
export const uploadArchiveDirectory = (options: UploadArchiveOptions) =>
  Effect.scoped(
    Effect.gen(function* () {
      const dryRun = options.dryRun ?? false;
      const cleanPrefix = options.prefix
        ? `${options.prefix.replaceAll(/^\/+|\/+$/g, "")}/`
        : "";
      const allFiles = collectRelativeFiles(options.sourceDir);
      const alreadyUploaded = loadUploadedKeys(options.stateFile);

      const pending = allFiles.filter(
        (relative) => !alreadyUploaded.has(`${cleanPrefix}${relative}`),
      );
      const skipped = allFiles.length - pending.length;

      yield* Effect.logInfo("Starting archive upload", {
        sourceDir: options.sourceDir,
        totalFiles: allFiles.length,
        skipped,
        remaining: pending.length,
        concurrency: options.concurrency,
        dryRun,
      });

      const stateStream = dryRun
        ? null
        : yield* acquireStateStream(options.stateFile);
      let uploaded = 0;
      let bytesUploaded = 0;

      yield* Effect.forEach(
        pending,
        (relative) =>
          Effect.gen(function* () {
            const fullPath = path.join(options.sourceDir, relative);
            const key = `${cleanPrefix}${relative}`;
            const body = yield* Effect.sync(() => fs.readFileSync(fullPath));

            if (!dryRun) {
              yield* options.uploader
                .putObject({
                  key,
                  body,
                  contentType: contentTypeForFile(fullPath),
                  cacheControl: IMMUTABLE_CACHE_CONTROL,
                })
                .pipe(
                  Effect.retry({
                    schedule: options.retrySchedule ?? defaultUploadRetry,
                    times: 4,
                  }),
                );
              stateStream?.write(`${key}\n`);
            }

            uploaded++;
            bytesUploaded += body.length;

            if (uploaded % 250 === 0 || uploaded === pending.length) {
              yield* Effect.logInfo("Archive upload progress", {
                uploaded,
                total: pending.length,
                bytesUploaded,
              });
            }
          }),
        { concurrency: options.concurrency, discard: true },
      );

      yield* Effect.logInfo("Archive upload complete", {
        totalFiles: allFiles.length,
        skipped,
        uploaded,
        bytesUploaded,
      });

      return {
        totalFiles: allFiles.length,
        skipped,
        uploaded,
        bytesUploaded,
      } satisfies UploadArchiveSummary;
    }),
  );

const r2UploadConfig = Config.all({
  R2_ENDPOINT: Config.NonEmptyString("R2_ENDPOINT"),
  R2_ACCESS_KEY_ID: Config.NonEmptyString("R2_ACCESS_KEY_ID"),
  R2_SECRET_ACCESS_KEY: Config.NonEmptyString("R2_SECRET_ACCESS_KEY").pipe(
    Config.map(Redacted.make),
  ),
  R2_MIGRATION_BUCKET: Config.NonEmptyString("R2_MIGRATION_BUCKET"),
});

const makeR2Uploader = Effect.gen(function* () {
  const config = yield* r2UploadConfig;

  const r2Layer = Layer.mergeAll(
    FetchHttpClient.layer,
    Layer.succeed(Endpoint, Effect.succeed(config.R2_ENDPOINT)),
    Layer.succeed(
      Credentials,
      Effect.succeed({
        accessKeyId: Redacted.make(config.R2_ACCESS_KEY_ID),
        secretAccessKey: config.R2_SECRET_ACCESS_KEY,
        sessionToken: undefined,
        region: "auto",
      }),
    ),
  );

  return {
    putObject: ({ key, body, contentType, cacheControl }) =>
      S3.putObject({
        Bucket: config.R2_MIGRATION_BUCKET,
        Key: key,
        Body: body,
        ContentType: contentType,
        CacheControl: cacheControl,
      }).pipe(
        Effect.asVoid,
        Effect.provide(r2Layer),
        Effect.mapError((cause) => new ArchiveUploadError({ key, cause })),
      ),
  } satisfies ArchiveUploader;
});

const program = Effect.gen(function* () {
  const { values } = parseArgs({
    options: {
      source: { type: "string" },
      prefix: { type: "string" },
      concurrency: { type: "string", default: "16" },
      "state-file": { type: "string" },
      "dry-run": { type: "boolean", default: false },
    },
  });

  const sourceDir = values.source;

  if (!sourceDir) {
    process.stderr.write(
      "Usage: R2_ENDPOINT=... R2_ACCESS_KEY_ID=... R2_SECRET_ACCESS_KEY=... R2_MIGRATION_BUCKET=... vpx scripts/migration/src/upload-archive.ts --source <r2-staging-dir> [--prefix <key-prefix>] [--concurrency 16] [--state-file <uploaded.txt>] [--dry-run]\n",
    );
    process.exit(1);
  }

  const concurrency = Math.max(
    1,
    Number.parseInt(values.concurrency, 10) || 16,
  );

  const uploader: ArchiveUploader = values["dry-run"]
    ? { putObject: () => Effect.void }
    : yield* makeR2Uploader;

  yield* uploadArchiveDirectory({
    sourceDir,
    uploader,
    prefix: values.prefix,
    concurrency,
    stateFile: values["state-file"],
    dryRun: values["dry-run"],
  });
});

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename);

if (isDirectRun) {
  NodeRuntime.runMain(program);
}

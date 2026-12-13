import { describe, expect, it } from "@effect/vitest";
import { Effect, Schedule } from "effect";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { UploadObjectInput } from "./upload-archive";
import {
  ArchiveUploadError,
  contentTypeForFile,
  uploadArchiveDirectory,
} from "./upload-archive";

describe("upload-archive", () => {
  it.effect(
    "uploads files with inferred content types, retries failures, and resumes from state file",
    () =>
      Effect.gen(function* () {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sigle-upload-"));
        const sourceDir = path.join(tmpDir, "staging");
        const stateFile = path.join(tmpDir, "uploaded.txt");

        try {
          fs.mkdirSync(path.join(sourceDir, "by-address"), { recursive: true });
          fs.mkdirSync(path.join(sourceDir, "buckets", "1abc", "photos"), {
            recursive: true,
          });
          fs.writeFileSync(
            path.join(sourceDir, "by-address", "SP123.json"),
            '{"address":"SP123"}',
          );
          fs.writeFileSync(
            path.join(sourceDir, "buckets", "1abc", "backup.zip"),
            Buffer.from([0x50, 0x4b, 0x05, 0x06]),
          );
          fs.writeFileSync(
            path.join(sourceDir, "buckets", "1abc", "photos", "img.png"),
            Buffer.from([0x89, 0x50, 0x4e, 0x47]),
          );

          // Simulate one file already uploaded in a previous run
          fs.writeFileSync(stateFile, "v1/by-address/SP123.json\n");

          const uploaded: Array<UploadObjectInput> = [];
          let failedOnce = false;

          const summary = yield* uploadArchiveDirectory({
            sourceDir,
            prefix: "v1",
            concurrency: 2,
            stateFile,
            retrySchedule: Schedule.recurs(2),
            uploader: {
              putObject: (input) =>
                Effect.suspend(() => {
                  if (!failedOnce && input.key.endsWith("backup.zip")) {
                    failedOnce = true;

                    return Effect.fail(
                      new ArchiveUploadError({
                        key: input.key,
                        cause: new Error("transient"),
                      }),
                    );
                  }

                  uploaded.push(input);

                  return Effect.void;
                }),
            },
          });

          expect(summary).toEqual({
            totalFiles: 3,
            skipped: 1,
            uploaded: 2,
            bytesUploaded: 8,
          });

          expect(uploaded.map((u) => u.key).sort()).toEqual([
            "v1/buckets/1abc/backup.zip",
            "v1/buckets/1abc/photos/img.png",
          ]);
          expect(
            uploaded.find((u) => u.key.endsWith("backup.zip"))?.contentType,
          ).toBe("application/zip");
          expect(
            uploaded.find((u) => u.key.endsWith("img.png"))?.contentType,
          ).toBe("image/png");
          expect(contentTypeForFile("manifest.json")).toBe(
            "application/json; charset=utf-8",
          );

          const recorded = fs
            .readFileSync(stateFile, "utf8")
            .trim()
            .split("\n");
          expect(recorded).toHaveLength(3);
        } finally {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        }
      }),
  );
});

# Legacy Gaia Archive Migration Scripts

Offline tooling to normalize legacy Gaia exports into a public-only static R2
archive (`by-address/`, `by-username/`, `buckets/<bucketId>/`).

## Privacy Boundary

The archive builder only reads `publicStories.json` from each bucket, extracts
unencrypted `type === "public"` stories, and copies only photos referenced by
those public stories. Encrypted `stories.json`, private drafts, and
unreferenced photos are skipped and never written to the output directory.

## Usage

### 1. (Optional) Enrich BNS v1 & BNS v2 usernames

Queries the mainnet BNS v1 contract (`SP000000000000000000002Q6VF78.bns`) and
BNS v2 API to produce a resumable JSONL cache mapping Stacks addresses to
historical and current BNS names:

```bash
HIRO_API_KEY=... vpx scripts/migration/src/enrich-bns.ts \
  --profile-dir /path/to/profile_buckets \
  --public-dir /path/to/public_stories_buckets \
  --sql-file /path/to/sigle_export.sql \
  --out /path/to/bns-cache.jsonl \
  --concurrency 4
```

### 2. Build the public R2 directory tree

Converts legacy Slate v1 JSON and TipTap v2 HTML stories to Markdown, resolves
same-bucket, cross-bucket, and inline base64 images, builds per-blog
`backup.zip` downloads, and writes static lookup indexes:

```bash
vpx scripts/migration/src/build-archive.ts \
  --profile-dir /path/to/profile_buckets \
  --public-dir /path/to/public_stories_buckets \
  --sql-file /path/to/sigle_export.sql \
  --bns-cache /path/to/bns-cache.jsonl \
  --out /path/to/r2-staging
```

Pass `--dry-run` (and optionally `--limit N`) to validate conversion without
writing output files.

### 3. Upload to the public R2 bucket

Upload `/path/to/r2-staging` to your public R2 bucket using the Effect S3
uploader (resumable via `--state-file`), with CORS enabled on the bucket for
`GET` requests from the Sigle web app:

```bash
R2_ENDPOINT=... \
R2_ACCESS_KEY_ID=... \
R2_SECRET_ACCESS_KEY=... \
R2_MIGRATION_BUCKET=... \
vpx scripts/migration/src/upload-archive.ts \
  --source /path/to/r2-staging \
  --state-file /path/to/r2-uploaded.txt \
  --concurrency 16
```

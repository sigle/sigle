import { NodeRuntime } from "@effect/platform-node";
import { Cl, cvToHex, hexToCV } from "@stacks/transactions";
import { Data, Duration, Effect, Option, Schedule, Schema } from "effect";
import {
  FetchHttpClient,
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
} from "effect/http";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  loadBnsCache,
  loadProfileBucketMappings,
  loadSqlStoryMappings,
  readPublicStoriesList,
} from "./archive-sources";
import { openZip } from "./zip";

const BNS_V1_CONTRACT_ADDRESS = "SP000000000000000000002Q6VF78";
const DEFAULT_HIRO_API_URL = "https://api.hiro.so";
const DEFAULT_BNSV2_API_URL = "https://api.bnsv2.com";
const REQUEST_TIMEOUT = Duration.seconds(15);

const CallReadResponseSchema = Schema.Struct({
  okay: Schema.Boolean,
  result: Schema.optionalKey(Schema.String),
});

const BufferCVSchema = Schema.Struct({
  type: Schema.Literal("buffer"),
  value: Schema.String,
});

const BnsV1ResolveCVSchema = Schema.Struct({
  type: Schema.Literal("ok"),
  value: Schema.Struct({
    type: Schema.Literal("tuple"),
    value: Schema.Struct({
      name: BufferCVSchema,
      namespace: BufferCVSchema,
    }),
  }),
});

const BnsV2NamesResponseSchema = Schema.Struct({
  names: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        full_name: Schema.optionalKey(Schema.String),
      }),
    ),
  ),
});

const decodeBnsV1ResolveCV = Schema.decodeUnknownOption(BnsV1ResolveCVSchema);

class RetryableHttpError extends Data.TaggedError("RetryableHttpError")<{
  readonly status: number;
  readonly url: string;
}> {}

class NonRetryableHttpError extends Data.TaggedError("NonRetryableHttpError")<{
  readonly status: number;
  readonly url: string;
}> {}

const defaultRetrySchedule = Schedule.jittered(
  Schedule.min([
    Schedule.exponential(Duration.millis(500)),
    Schedule.spaced(Duration.seconds(30)),
  ]),
);

function hexToUtf8(hex: string): string {
  return Buffer.from(hex.replace(/^0x/, ""), "hex").toString("utf8");
}

function executeWithRetry(
  request: HttpClientRequest.HttpClientRequest,
  retrySchedule: Schedule.Schedule<unknown, unknown> = defaultRetrySchedule,
) {
  return Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient;

    const response = yield* http
      .execute(request)
      .pipe(Effect.timeout(REQUEST_TIMEOUT));

    if (response.status === 429 || response.status >= 500) {
      const retryAfterSec = Number(response.headers["retry-after"] ?? "");

      if (Number.isFinite(retryAfterSec) && retryAfterSec > 0) {
        yield* Effect.sleep(Duration.seconds(Math.min(retryAfterSec, 60)));
      }

      return yield* new RetryableHttpError({
        status: response.status,
        url: request.url,
      });
    }

    if (response.status < 200 || response.status >= 300) {
      return yield* new NonRetryableHttpError({
        status: response.status,
        url: request.url,
      });
    }

    return response;
  }).pipe(
    Effect.retry({
      schedule: retrySchedule,
      times: 4,
      while: (error) => error._tag !== "NonRetryableHttpError",
    }),
  );
}

export interface BnsLookupOptions {
  readonly hiroApiUrl: string;
  readonly hiroApiKey?: string;
  readonly bnsV2ApiUrl: string;
  readonly retrySchedule?: Schedule.Schedule<unknown, unknown>;
}

/**
 * Resolves a Stacks address's BNS v1 name directly from the immutable mainnet
 * BNS v1 contract (`SP000000000000000000002Q6VF78.bns::resolve-principal`).
 */
export const fetchBnsV1Name = (address: string, options: BnsLookupOptions) =>
  Effect.gen(function* () {
    let request = HttpClientRequest.post(
      `${options.hiroApiUrl.replace(/\/+$/, "")}/v2/contracts/call-read/${BNS_V1_CONTRACT_ADDRESS}/bns/resolve-principal`,
    ).pipe(
      HttpClientRequest.bodyJsonUnsafe({
        sender: BNS_V1_CONTRACT_ADDRESS,
        arguments: [cvToHex(Cl.principal(address))],
      }),
    );

    if (options.hiroApiKey) {
      request = HttpClientRequest.setHeader(
        request,
        "x-api-key",
        options.hiroApiKey,
      );
    }

    const response = yield* executeWithRetry(request, options.retrySchedule);
    const body = yield* HttpClientResponse.schemaBodyJson(
      CallReadResponseSchema,
    )(response);

    if (!body.okay || body.result === undefined) {
      return null;
    }

    const parsed = decodeBnsV1ResolveCV(hexToCV(body.result));

    if (Option.isNone(parsed)) {
      return null;
    }

    const { name, namespace } = parsed.value.value.value;
    const fullName = `${hexToUtf8(name.value)}.${hexToUtf8(namespace.value)}`
      .trim()
      .toLowerCase();

    return fullName.includes(".") ? fullName : null;
  }).pipe(
    Effect.catch((error) =>
      Effect.logWarning("BNS v1 lookup failed, continuing without v1 name", {
        address,
        error: String(error),
      }).pipe(Effect.as(null)),
    ),
  );

/**
 * Resolves valid BNS v2 names owned by a Stacks address via `api.bnsv2.com`
 * (covers `.btc` names migrated to BNS v2).
 */
export const fetchBnsV2Names = (address: string, options: BnsLookupOptions) =>
  Effect.gen(function* () {
    const request = HttpClientRequest.get(
      `${options.bnsV2ApiUrl.replace(/\/+$/, "")}/names/address/${encodeURIComponent(address)}/valid`,
    );

    const response = yield* executeWithRetry(request, options.retrySchedule);
    const body = yield* HttpClientResponse.schemaBodyJson(
      BnsV2NamesResponseSchema,
    )(response);

    const names: Array<string> = [];

    for (const entry of body.names ?? []) {
      const normalized = entry.full_name?.trim().toLowerCase();

      if (normalized?.includes(".")) {
        names.push(normalized);
      }
    }

    return names;
  }).pipe(
    Effect.catch((error) =>
      Effect.logWarning("BNS v2 lookup failed, continuing without v2 names", {
        address,
        error: String(error),
      }).pipe(Effect.as([] as Array<string>)),
    ),
  );

/**
 * Resolves and deduplicates BNS v1 (primary) and BNS v2 (secondary) names for
 * a single Stacks address.
 */
export const lookupAddressNames = (
  address: string,
  options: BnsLookupOptions,
) =>
  Effect.all([
    fetchBnsV1Name(address, options),
    fetchBnsV2Names(address, options),
  ]).pipe(
    Effect.map(([v1Name, v2Names]) =>
      [...new Set([...(v1Name ? [v1Name] : []), ...v2Names])].sort(),
    ),
  );

export interface EnrichAddressesOptions extends BnsLookupOptions {
  readonly addresses: ReadonlyArray<string>;
  readonly outPath: string;
  readonly concurrency: number;
}

export interface EnrichSummary {
  readonly cached: number;
  readonly checked: number;
  readonly withNames: number;
}

function acquireAppendStream(outPath: string) {
  return Effect.acquireRelease(
    Effect.sync(() => {
      fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });

      return fs.createWriteStream(outPath, { flags: "a" });
    }),
    (stream) =>
      Effect.callback<void>((resume) => {
        stream.end(() => {
          resume(Effect.void);
        });
      }),
  );
}

/**
 * Enriches pending Stacks addresses with BNS v1 + v2 names using bounded
 * concurrency, flushing the JSONL cache cleanly on completion or interruption.
 */
export const enrichAddresses = (options: EnrichAddressesOptions) =>
  Effect.scoped(
    Effect.gen(function* () {
      const existing = loadBnsCache(options.outPath);
      const pending = options.addresses.filter(
        (address) => !existing.has(address),
      );

      yield* Effect.logInfo("Starting BNS enrichment", {
        cached: existing.size,
        remaining: pending.length,
        concurrency: options.concurrency,
      });

      const stream = yield* acquireAppendStream(options.outPath);
      let checked = 0;
      let withNames = 0;

      yield* Effect.forEach(
        pending,
        (address) =>
          Effect.gen(function* () {
            const names = yield* lookupAddressNames(address, options);

            if (names.length > 0) {
              withNames++;
            }

            stream.write(`${JSON.stringify({ address, names })}\n`);
            checked++;

            if (checked % 50 === 0 || checked === pending.length) {
              yield* Effect.logInfo("BNS enrichment progress", {
                checked,
                total: pending.length,
                withNames,
              });
            }
          }),
        { concurrency: options.concurrency, discard: true },
      );

      yield* Effect.logInfo("BNS enrichment complete", {
        outPath: options.outPath,
        cached: existing.size,
        checked,
        withNames,
      });

      return {
        cached: existing.size,
        checked,
        withNames,
      } satisfies EnrichSummary;
    }),
  );

function collectActiveStacksAddresses(options: {
  readonly profileDir: string;
  readonly publicDir: string;
  readonly sqlFile?: string;
}): Array<string> {
  const bucketToStacks = loadProfileBucketMappings(options.profileDir);
  const storyIdToStacks = loadSqlStoryMappings(options.sqlFile);
  const addresses = new Set<string>();

  for (const file of fs.readdirSync(options.publicDir)) {
    if (!file.endsWith(".zip")) {
      continue;
    }

    const bucketId = file.slice(0, -4);
    const zip = openZip(path.join(options.publicDir, file));

    if (!zip) {
      continue;
    }

    try {
      const list = readPublicStoriesList(zip.readEntry("publicStories.json"));

      if (list.length === 0) {
        continue;
      }

      const fromProfile = bucketToStacks.get(bucketId);

      if (fromProfile) {
        for (const addr of fromProfile) {
          addresses.add(addr);
        }
      }

      for (const story of list) {
        const fromSql = story.id ? storyIdToStacks.get(story.id) : undefined;

        if (fromSql) {
          addresses.add(fromSql);
        }
      }
    } finally {
      zip.close();
    }
  }

  return [...addresses].sort();
}

const program = Effect.gen(function* () {
  const { values } = parseArgs({
    options: {
      "profile-dir": { type: "string" },
      "public-dir": { type: "string" },
      "sql-file": { type: "string" },
      out: { type: "string" },
      concurrency: { type: "string", default: "4" },
      limit: { type: "string" },
      "hiro-api-url": { type: "string", default: DEFAULT_HIRO_API_URL },
      "hiro-api-key": { type: "string" },
      "bnsv2-api-url": { type: "string", default: DEFAULT_BNSV2_API_URL },
    },
  });

  const profileDir = values["profile-dir"];
  const publicDir = values["public-dir"];
  const outPath = values.out;

  if (!profileDir || !publicDir || !outPath) {
    process.stderr.write(
      "Usage: vpx scripts/migration/src/enrich-bns.ts --profile-dir <dir> --public-dir <dir> --out <bns-cache.jsonl> [--sql-file <file>] [--concurrency 4] [--limit N]\n",
    );
    process.exit(1);
  }

  const concurrency = Math.max(1, Number.parseInt(values.concurrency, 10) || 4);
  const limit = values.limit ? Number.parseInt(values.limit, 10) : undefined;
  const hiroApiKey = values["hiro-api-key"] ?? process.env.HIRO_API_KEY;

  const allAddresses = collectActiveStacksAddresses({
    profileDir,
    publicDir,
    sqlFile: values["sql-file"],
  });
  const targetAddresses =
    limit !== undefined ? allAddresses.slice(0, limit) : allAddresses;

  yield* enrichAddresses({
    addresses: targetAddresses,
    outPath,
    concurrency,
    hiroApiUrl: values["hiro-api-url"],
    hiroApiKey,
    bnsV2ApiUrl: values["bnsv2-api-url"],
  });
}).pipe(Effect.provide(FetchHttpClient.layer));

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename);

if (isDirectRun) {
  NodeRuntime.runMain(program);
}

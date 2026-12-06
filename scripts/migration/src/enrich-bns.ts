import { Cl, cvToHex, hexToCV } from "@stacks/transactions";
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  maxAttempts = 5,
): Promise<Response> {
  let attempt = 0;

  while (true) {
    attempt++;
    const response = await fetch(url, init).catch(() => null);

    if (response && response.status !== 429 && response.status < 500) {
      return response;
    }

    if (attempt >= maxAttempts) {
      if (response) {
        return response;
      }

      throw new Error(`Request failed after ${maxAttempts} attempts: ${url}`);
    }

    const retryAfterSec = Number(response?.headers.get("retry-after") ?? "");
    const backoffMs =
      Number.isFinite(retryAfterSec) && retryAfterSec > 0
        ? retryAfterSec * 1000
        : Math.min(30_000, 500 * 2 ** attempt);

    await sleep(backoffMs);
  }
}

function hexToUtf8(hex: string): string {
  return Buffer.from(hex.replace(/^0x/, ""), "hex").toString("utf8");
}

interface CallReadResponse {
  readonly okay?: unknown;
  readonly result?: unknown;
}

interface BnsV2NamesResponse {
  readonly names?: ReadonlyArray<{ readonly full_name?: unknown }>;
}

function isObject(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

/**
 * Resolves a Stacks address's BNS v1 name directly from the immutable mainnet
 * BNS v1 contract (`SP000000000000000000002Q6VF78.bns::resolve-principal`).
 */
export async function fetchBnsV1Name(
  address: string,
  options: { readonly hiroApiUrl: string; readonly hiroApiKey?: string },
): Promise<string | null> {
  const headers = new Headers({
    "Content-Type": "application/json",
  });

  if (options.hiroApiKey) {
    headers.set("x-api-key", options.hiroApiKey);
  }

  const response = await fetchWithRetry(
    `${options.hiroApiUrl.replace(/\/+$/, "")}/v2/contracts/call-read/${BNS_V1_CONTRACT_ADDRESS}/bns/resolve-principal`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        sender: BNS_V1_CONTRACT_ADDRESS,
        arguments: [cvToHex(Cl.principal(address))],
      }),
    },
  );

  if (!response.ok) {
    return null;
  }

  const json: unknown = await response.json();

  if (!isObject(json)) {
    return null;
  }

  const parsed = json as CallReadResponse;

  if (parsed.okay !== true || typeof parsed.result !== "string") {
    return null;
  }

  const cv = hexToCV(parsed.result);

  if (cv.type !== "ok" || cv.value.type !== "tuple") {
    return null;
  }

  const nameCv = cv.value.value.name;
  const namespaceCv = cv.value.value.namespace;

  if (nameCv?.type !== "buffer" || namespaceCv?.type !== "buffer") {
    return null;
  }

  const fullName = `${hexToUtf8(nameCv.value)}.${hexToUtf8(namespaceCv.value)}`
    .trim()
    .toLowerCase();

  return fullName.includes(".") ? fullName : null;
}

/**
 * Resolves valid BNS v2 names owned by a Stacks address via `api.bnsv2.com`
 * (covers `.btc` names migrated to BNS v2).
 */
export async function fetchBnsV2Names(
  address: string,
  bnsV2ApiUrl: string,
): Promise<Array<string>> {
  const response = await fetchWithRetry(
    `${bnsV2ApiUrl.replace(/\/+$/, "")}/names/address/${encodeURIComponent(address)}/valid`,
    { method: "GET" },
  );

  if (!response.ok) {
    return [];
  }

  const json: unknown = await response.json();

  if (!isObject(json)) {
    return [];
  }

  const parsed = json as BnsV2NamesResponse;

  if (parsed.names === undefined) {
    return [];
  }

  const result: Array<string> = [];

  for (const entry of parsed.names) {
    if (typeof entry.full_name === "string") {
      const normalized = entry.full_name.trim().toLowerCase();

      if (normalized.includes(".")) {
        result.push(normalized);
      }
    }
  }

  return result;
}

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

async function main() {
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
  const existing = loadBnsCache(outPath);

  const pending = allAddresses
    .filter((addr) => !existing.has(addr))
    .slice(0, limit ?? allAddresses.length);

  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  const outStream = fs.createWriteStream(outPath, { flags: "a" });

  process.stdout.write(
    `BNS enrichment: ${existing.size} cached, ${pending.length} remaining (concurrency=${concurrency}).\n`,
  );

  let completed = 0;
  let foundNames = 0;
  let cursor = 0;

  const worker = async () => {
    while (true) {
      const index = cursor;
      cursor++;

      if (index >= pending.length) {
        return;
      }

      const address = pending[index];

      if (!address) {
        return;
      }

      const [v1Name, v2Names] = await Promise.all([
        fetchBnsV1Name(address, {
          hiroApiUrl: values["hiro-api-url"],
          hiroApiKey,
        }),
        fetchBnsV2Names(address, values["bnsv2-api-url"]),
      ]);

      const names = [
        ...new Set([...(v1Name ? [v1Name] : []), ...v2Names]),
      ].sort();

      if (names.length > 0) {
        foundNames++;
      }

      outStream.write(`${JSON.stringify({ address, names })}\n`);
      completed++;

      if (completed % 50 === 0 || completed === pending.length) {
        process.stdout.write(
          `Progress: ${completed}/${pending.length} checked (${foundNames} with names).\n`,
        );
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  await new Promise<void>((resolve, reject) => {
    outStream.end((err?: Error | null) => {
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    });
  });

  process.stdout.write(`Done. Cache written to ${outPath}\n`);
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename);

if (isDirectRun) {
  await main();
}

import {
  addressFromVersionHash,
  addressToString,
  AddressVersion,
} from "@stacks/transactions";
import crypto from "node:crypto";

const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

const BASE58_MAP = new Map<string, number>(
  Array.from(
    { length: BASE58_ALPHABET.length },
    (_, index) => [BASE58_ALPHABET[index] ?? "", index] as const,
  ),
);

function doubleSha256(data: Uint8Array): Buffer {
  return crypto
    .createHash("sha256")
    .update(crypto.createHash("sha256").update(data).digest())
    .digest();
}

/**
 * Decodes a Base58Check-encoded Bitcoin address (`1...` P2PKH or `3...` P2SH)
 * into its version byte and 20-byte hash160 payload, verifying the checksum.
 */
export function decodeBase58Check(
  address: string,
): { readonly version: number; readonly hash160: Buffer } | null {
  if (!address || address.length < 26 || address.length > 35) {
    return null;
  }

  let leadingZeros = 0;

  while (leadingZeros < address.length && address[leadingZeros] === "1") {
    leadingZeros++;
  }

  let value = 0n;

  for (const char of address) {
    const digit = BASE58_MAP.get(char);

    if (digit === undefined) {
      return null;
    }

    value = value * 58n + BigInt(digit);
  }

  const bytes: Array<number> = [];

  while (value > 0n) {
    bytes.push(Number(value & 0xffn));
    value >>= 8n;
  }

  bytes.reverse();

  const decoded = Buffer.concat([
    Buffer.alloc(leadingZeros, 0),
    Buffer.from(bytes),
  ]);

  if (decoded.length !== 25) {
    return null;
  }

  const payload = decoded.subarray(0, 21);
  const checksum = decoded.subarray(21, 25);
  const expected = doubleSha256(payload).subarray(0, 4);

  if (!checksum.equals(expected)) {
    return null;
  }

  return {
    version: payload[0] ?? 0,
    hash160: Buffer.from(payload.subarray(1, 21)),
  };
}

/**
 * Converts a legacy Blockstack/Bitcoin mainnet identity address (`1...` or
 * `3...`) to its corresponding Stacks mainnet address (`SP...` or `SM...`).
 */
export function b58ToStacksAddress(b58Address: string): string | null {
  const decoded = decodeBase58Check(b58Address);

  if (!decoded) {
    return null;
  }

  const stacksVersion =
    decoded.version === 0
      ? AddressVersion.MainnetSingleSig
      : decoded.version === 5
        ? AddressVersion.MainnetMultiSig
        : null;

  if (stacksVersion === null) {
    return null;
  }

  return addressToString(
    addressFromVersionHash(stacksVersion, decoded.hash160.toString("hex")),
  );
}

const GAIA_HUB_URL_REGEX =
  /^https?:\/\/([^/]+)\/hub\/([13][a-km-zA-HJ-NP-Z1-9]{25,34})\/(.*)$/;

const KNOWN_GAIA_HOSTS = new Set(["gaia.blockstack.org", "gaia.hiro.so"]);

export interface ParsedGaiaUrl {
  readonly host: string;
  readonly bucketId: string;
  readonly relativePath: string;
}

/**
 * Parses a legacy Gaia hub URL (`gaia.blockstack.org` or `gaia.hiro.so`) into
 * its bucket id and URL-decoded relative file path.
 */
export function parseGaiaHubUrl(url: string): ParsedGaiaUrl | null {
  const match = GAIA_HUB_URL_REGEX.exec(url.trim());

  if (!match) {
    return null;
  }

  const host = match[1]?.toLowerCase() ?? "";
  const bucketId = match[2] ?? "";
  const rawPath = match[3] ?? "";

  if (!KNOWN_GAIA_HOSTS.has(host) || !bucketId || !rawPath) {
    return null;
  }

  let relativePath = rawPath;

  try {
    relativePath = decodeURIComponent(rawPath);
  } catch {
    // Keep the raw path if percent-decoding fails.
  }

  return { host, bucketId, relativePath };
}

/**
 * Extracts the bucket id from a Gaia hub base URL stored in `profile.json`
 * (`claim.apps["https://app.sigle.io"]`).
 */
export function parseGaiaBucketFromAppUrl(url: string): string | null {
  const match = /\/hub\/([13][a-km-zA-HJ-NP-Z1-9]{25,34})\/?$/.exec(url.trim());

  return match?.[1] ?? null;
}

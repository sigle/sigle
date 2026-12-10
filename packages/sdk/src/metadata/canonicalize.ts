const compareUtf16CodeUnits = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;

const serializeString = (value: string): string => {
  if (!value.isWellFormed()) {
    throw new TypeError("Cannot canonicalize string with lone surrogate");
  }

  // ECMAScript `JSON.stringify` matches RFC 8785 §3.2.2.2 for well-formed
  // strings (control escapes, lowercase `\u00xx`, unescaped `/`).
  return JSON.stringify(value);
};

interface JsonConvertible {
  toJSON: () => JsonValue | undefined;
}

type JsonPrimitive = string | number | boolean | null;
type JsonValue =
  | JsonPrimitive
  | Array<JsonValue>
  | { [key: string]: JsonValue };

const isJsonConvertible = (value: unknown): value is JsonConvertible =>
  typeof value === "object" &&
  value !== null &&
  "toJSON" in value &&
  typeof value.toJSON === "function";

function serialize(value: unknown, seen: Set<unknown>): string | undefined {
  if (value === null) {
    return "null";
  }

  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false";
    case "number":
      if (!Number.isFinite(value)) {
        throw new TypeError("Cannot canonicalize non-finite number");
      }

      // ECMAScript `JSON.stringify` matches RFC 8785 §3.2.2.3 for finite
      // numbers, including normalizing `-0` to `"0"`.
      return JSON.stringify(value);
    case "string":
      return serializeString(value);
    case "undefined":
    case "function":
    case "symbol":
      return undefined;
    case "bigint":
      throw new TypeError("Cannot canonicalize BigInt value");
    case "object": {
      if (seen.has(value)) {
        throw new TypeError("Cannot canonicalize circular structure");
      }

      seen.add(value);

      try {
        if (isJsonConvertible(value)) {
          return serialize(value.toJSON(), seen);
        }

        if (Array.isArray(value)) {
          const items: Array<string> = [];

          for (const element of value) {
            items.push(serialize(element, seen) ?? "null");
          }

          return `[${items.join(",")}]`;
        }

        const entries: Array<[string, unknown]> = Object.entries(value);
        entries.sort(([a], [b]) => compareUtf16CodeUnits(a, b));

        const properties: Array<string> = [];

        for (const [key, propertyValue] of entries) {
          const serializedValue = serialize(propertyValue, seen);

          if (serializedValue !== undefined) {
            properties.push(`${serializeString(key)}:${serializedValue}`);
          }
        }

        return `{${properties.join(",")}}`;
      } finally {
        seen.delete(value);
      }
    }
  }
}

/**
 * Serializes a JSON value according to RFC 8785 (JSON Canonicalization Scheme,
 * JCS): object keys are recursively sorted by UTF-16 code unit order, with no
 * insignificant whitespace and ECMAScript number/string serialization.
 */
export function canonicalizeJson(value: unknown): string {
  const serialized = serialize(value, new Set());

  if (serialized === undefined) {
    throw new TypeError("Cannot canonicalize value to JSON");
  }

  return serialized;
}

/**
 * Serializes metadata (`$schema` and `content`, excluding `signature` and any
 * extra top-level properties) as RFC 8785 (JCS) canonical JSON. The UTF-8
 * SHA-256 digest of this string is committed in the SIP-018 structured signing
 * payload (`createPostSigningData`) and verified by `verifyMetadataSignature`.
 */
export function serializeMetadataForSigning(metadata: {
  $schema: string;
  content: unknown;
  signature?: string;
}): string {
  return canonicalizeJson({
    $schema: metadata.$schema,
    content: metadata.content,
  });
}

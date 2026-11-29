/**
 * JSON with object keys sorted and no whitespace, following the JSON
 * Canonicalization Scheme (RFC 8785): keys compare by UTF-16 code units, and
 * strings and numbers serialize as `JSON.stringify` does. Built as a string,
 * so integer-like keys aren't moved first as in JavaScript objects. Keys with
 * an `undefined` value are left out, as `JSON.stringify` does.
 */
const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? "null" : canonicalJson(item))).join(",")}]`;
  }

  if (typeof value === "object" && value !== null) {
    const members = Object.entries(value)
      .filter(([, member]) => member !== undefined)
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(
        ([key, member]) => `${JSON.stringify(key)}:${canonicalJson(member)}`,
      );

    return `{${members.join(",")}}`;
  }

  return JSON.stringify(value);
};

/**
 * The message the author of a post signs: the canonical JSON of its `$schema`
 * and `content`. Key order and other top-level properties, such as the
 * signature, don't change it, so any language can rebuild it from the
 * metadata.
 */
export const serializeMetadataForSigning = (metadata: {
  readonly $schema: string;
  readonly content: unknown;
}): string =>
  canonicalJson({ $schema: metadata.$schema, content: metadata.content });

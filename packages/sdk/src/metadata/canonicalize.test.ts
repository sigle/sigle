import { describe, expect, it } from "vite-plus/test";
import {
  canonicalizeJson,
  serializeMetadataForSigning,
} from "./canonicalize.js";
import { PostMetadataSchemaId } from "./config.js";

describe(canonicalizeJson, () => {
  it("serializes primitives according to RFC 8785", () => {
    expect(canonicalizeJson(null)).toBe("null");
    expect(canonicalizeJson(true)).toBe("true");
    expect(canonicalizeJson(false)).toBe("false");
    expect(canonicalizeJson(0)).toBe("0");
    expect(canonicalizeJson(-0)).toBe("0");
    expect(canonicalizeJson(1e20)).toBe("100000000000000000000");
    expect(canonicalizeJson(1e21)).toBe("1e+21");
    expect(canonicalizeJson(1 / 3)).toBe("0.3333333333333333");
    expect(canonicalizeJson("hello/world")).toBe('"hello/world"');
    expect(canonicalizeJson('€\n\t\u0000\u001f"\\')).toBe(
      String.raw`"€\n\t\u0000\u001f\"\\"`,
    );
  });

  // RFC 8785 Section 3.2.3 sorting test vector (UTF-16 code unit order, where
  // astral surrogate pairs like U+1F600 sort before BMP characters >= U+E000).
  it("sorts object keys by UTF-16 code unit order (RFC 8785 §3.2.3)", () => {
    const input = {
      "\u20ac": "Euro Sign",
      "\r": "Carriage Return",
      "\u000a": "Newline",
      "1": "One",
      "\u0080": "Control",
      "\ufb33": "Hebrew Letter Dalet With Dagesh",
      "\ud83d\ude00": "Emoji: Grinning Face",
      "\u00f6": "Latin Small Letter O With Diaeresis",
    };

    expect(canonicalizeJson(input)).toBe(
      '{"\\n":"Newline","\\r":"Carriage Return","1":"One","\u0080":"Control","\u00f6":"Latin Small Letter O With Diaeresis","\u20ac":"Euro Sign","\ud83d\ude00":"Emoji: Grinning Face","\ufb33":"Hebrew Letter Dalet With Dagesh"}',
    );
  });

  it("recursively sorts nested objects while preserving array order", () => {
    const a = {
      z: [
        { b: 2, a: 1 },
        { d: 4, c: 3 },
      ],
      a: { y: true, x: "hi" },
    };
    const b = {
      a: { x: "hi", y: true },
      z: [
        { a: 1, b: 2 },
        { c: 3, d: 4 },
      ],
    };

    expect(canonicalizeJson(a)).toBe(
      '{"a":{"x":"hi","y":true},"z":[{"a":1,"b":2},{"c":3,"d":4}]}',
    );
    expect(canonicalizeJson(a)).toBe(canonicalizeJson(b));
  });

  it("omits undefined object properties and serializes undefined array elements as null", () => {
    expect(
      canonicalizeJson({
        b: undefined,
        a: 1,
        c: [1, undefined, null, 2],
      }),
    ).toBe('{"a":1,"c":[1,null,null,2]}');
  });

  it("supports toJSON and allows shared non-circular references", () => {
    const shared = { b: 2, a: 1 };
    const date = new Date("2026-01-01T00:00:00.000Z");

    expect(
      canonicalizeJson({
        second: shared,
        first: shared,
        date,
        omitted: { toJSON: () => undefined },
      }),
    ).toBe(
      '{"date":"2026-01-01T00:00:00.000Z","first":{"a":1,"b":2},"second":{"a":1,"b":2}}',
    );
  });

  it("throws on non-finite numbers, BigInt, undefined, and circular references", () => {
    expect(() => canonicalizeJson(Number.NaN)).toThrow(TypeError);
    expect(() => canonicalizeJson(Number.POSITIVE_INFINITY)).toThrow(TypeError);
    expect(() => canonicalizeJson(Number.NEGATIVE_INFINITY)).toThrow(TypeError);
    expect(() => canonicalizeJson(1n)).toThrow(TypeError);
    expect(() => canonicalizeJson(undefined)).toThrow(TypeError);

    interface CyclicNode {
      self?: CyclicNode;
    }

    const cyclic: CyclicNode = {};
    cyclic.self = cyclic;
    expect(() => canonicalizeJson(cyclic)).toThrow(TypeError);
  });

  it("rejects lone surrogates in string values and object keys while preserving valid surrogate pairs", () => {
    expect(canonicalizeJson("😀")).toBe('"😀"');
    expect(canonicalizeJson({ "😀": "ok" })).toBe('{"😀":"ok"}');

    expect(() => canonicalizeJson("\ud800")).toThrow(TypeError);
    expect(() => canonicalizeJson("\udfff")).toThrow(TypeError);
    expect(() => canonicalizeJson("\udc00\ud800")).toThrow(TypeError);
    expect(() => canonicalizeJson({ "\ud800": "value" })).toThrow(TypeError);
    expect(() => canonicalizeJson({ "\udfff": "value" })).toThrow(TypeError);
  });
});

describe(serializeMetadataForSigning, () => {
  it("strips signature and produces identical output regardless of key order", () => {
    const schemaOrder = {
      $schema: PostMetadataSchemaId.LATEST,
      content: {
        id: "post-1",
        author: "SP2PT21HM9BNTN8JNQ5CV5YKDGXDSMPPS8JF7TC39",
        title: "Hello",
        content: "# Body",
        excerpt: "Body",
        attributes: { b: 2, a: "one" },
      },
      signature: "0".repeat(130),
    };

    const reordered = {
      signature: "f".repeat(130),
      content: {
        attributes: { a: "one", b: 2 },
        excerpt: "Body",
        title: "Hello",
        content: "# Body",
        author: "SP2PT21HM9BNTN8JNQ5CV5YKDGXDSMPPS8JF7TC39",
        id: "post-1",
      },
      $schema: PostMetadataSchemaId.LATEST,
    };

    const serialized = serializeMetadataForSigning(schemaOrder);

    expect(serialized).toBe(serializeMetadataForSigning(reordered));
    expect(serialized).not.toContain("signature");
    expect(serialized).toBe(
      '{"$schema":"https://json-schemas.sigle.io/posts/1.0.0.json","content":{"attributes":{"a":"one","b":2},"author":"SP2PT21HM9BNTN8JNQ5CV5YKDGXDSMPPS8JF7TC39","content":"# Body","excerpt":"Body","id":"post-1","title":"Hello"}}',
    );
  });

  it("ignores extra top-level properties outside $schema and content", () => {
    const base = {
      $schema: PostMetadataSchemaId.LATEST,
      content: { id: "post-1" },
    };

    const withExtra = {
      ...base,
      extra: "ignored",
    };

    expect(serializeMetadataForSigning(withExtra)).toBe(
      serializeMetadataForSigning(base),
    );
  });
});

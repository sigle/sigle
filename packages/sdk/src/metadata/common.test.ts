import { describe, expect, it } from "vite-plus/test";
import { LocaleSchema, SignatureSchema, TagSchema } from "./common.js";

describe("SignatureSchema", () => {
  it.each(["a".repeat(130), "0F".repeat(65)])("accepts %s", (signature) => {
    expect(SignatureSchema.safeParse(signature).success).toBe(true);
  });

  it.each([
    ["129 characters", "a".repeat(129)],
    ["131 characters", "a".repeat(131)],
    ["a 0x prefix", `0x${"a".repeat(128)}`],
    ["a non-hex character", `${"a".repeat(129)}g`],
    ["an empty string", ""],
  ])("rejects %s", (_name, signature) => {
    expect(SignatureSchema.safeParse(signature).success).toBe(false);
  });
});

describe("LocaleSchema", () => {
  it.each([
    "en",
    "fil",
    "pt-BR",
    "zh-Hant-TW",
    "es-419",
    "de-CH-1996",
    "sl-rozaj",
  ])("accepts %s", (locale) => {
    expect(LocaleSchema.safeParse(locale).success).toBe(true);
  });

  it.each([
    ["one letter", "e"],
    ["an underscore", "pt_BR"],
    ["a trailing hyphen", "en-"],
    ["a space", "en US"],
    ["over 35 characters", `en-${"abcdefgh-".repeat(4)}`],
  ])("rejects %s", (_name, locale) => {
    expect(LocaleSchema.safeParse(locale).success).toBe(false);
  });
});

describe("TagSchema", () => {
  it("accepts a tag with spaces around words", () => {
    expect(TagSchema.safeParse("web 3").success).toBe(true);
  });

  it.each([
    ["an empty tag", ""],
    ["spaces only", "   "],
    ["a tab and a line break", "\t\n"],
  ])("rejects %s", (_name, tag) => {
    expect(TagSchema.safeParse(tag).success).toBe(false);
  });
});

import { describe, expect, it } from "@effect/vitest";
import { EXCERPT_LENGTH, excerptFromMarkdown } from "@/lib/excerpt";

describe(excerptFromMarkdown, () => {
  it("keeps the text of the Markdown, one blank line between blocks", () => {
    expect(
      excerptFromMarkdown(
        [
          "# A *title*",
          "",
          "Some **bold**, `code` and a [link](https://example.com),",
          "on two lines.",
          "",
          "![A cover](ar://cover)",
          "",
          "> A ~~quote~~",
          "",
          "- one",
          "- two",
          "",
          "<div>raw html</div>",
          "",
          "| a | b |",
          "| - | - |",
          "| 1 | 2 |",
        ].join("\n"),
      ),
    ).toBe(
      [
        "A title",
        "Some bold, code and a link, on two lines.",
        "A quote",
        "one",
        "two",
        "a b",
        "1 2",
      ].join("\n\n"),
    );
  });

  it(`keeps the first ${EXCERPT_LENGTH} characters`, () => {
    expect(excerptFromMarkdown("word ".repeat(200))).toBe(
      "word ".repeat(70).trimEnd(),
    );
    expect(excerptFromMarkdown("a".repeat(1000))).toHaveLength(EXCERPT_LENGTH);
  });

  it("never splits a character outside the Basic Multilingual Plane", () => {
    const excerpt = excerptFromMarkdown("😀".repeat(400));

    expect(Array.from(excerpt)).toHaveLength(EXCERPT_LENGTH);
    expect(excerpt.isWellFormed()).toBe(true);
  });

  it("is empty for a body without text", () => {
    expect(excerptFromMarkdown("![Only an image](ar://image)\n\n---")).toBe("");
  });
});

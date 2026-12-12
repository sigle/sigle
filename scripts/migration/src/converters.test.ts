import { describe, expect, it } from "vitest";
import {
  decodeDataImageUri,
  detectImageExtension,
  extractExcerpt,
  htmlToMarkdown,
  LEGACY_IMAGE_SCHEME,
  renderBackupMarkdown,
  slateToMarkdown,
  slugifyFilename,
} from "./converters";

describe("slateToMarkdown", () => {
  it("converts Slate v1 headings, marks, links, lists, quotes, images, and tables", () => {
    const slateDoc = {
      document: {
        nodes: [
          {
            object: "block",
            type: "heading-one",
            nodes: [{ object: "text", leaves: [{ text: "Main Heading" }] }],
          },
          {
            object: "block",
            type: "paragraph",
            nodes: [
              {
                object: "text",
                leaves: [
                  { text: "Hello " },
                  { text: "bold ", marks: [{ type: "bold" }] },
                  { text: "and " },
                  { text: "italic", marks: [{ type: "italic" }] },
                  { text: " with " },
                  { text: "inline()", marks: [{ type: "code" }] },
                  { text: " and " },
                  { text: "underlined", marks: [{ type: "underlined" }] },
                ],
              },
              {
                object: "inline",
                type: "link",
                data: { href: "https://sigle.io" },
                nodes: [{ object: "text", leaves: [{ text: "Sigle" }] }],
              },
            ],
          },
          {
            object: "block",
            type: "block-quote",
            nodes: [{ object: "text", leaves: [{ text: "Write freely." }] }],
          },
          {
            object: "block",
            type: "bulleted-list",
            nodes: [
              {
                object: "block",
                type: "list-item",
                nodes: [{ object: "text", leaves: [{ text: "First" }] }],
              },
              {
                object: "block",
                type: "list-item",
                nodes: [{ object: "text", leaves: [{ text: "Second" }] }],
              },
            ],
          },
          {
            object: "block",
            type: "image",
            data: {
              src: "https://gaia.blockstack.org/hub/1abc/photos/a.png",
              alt: "Chart",
            },
            nodes: [{ object: "text", leaves: [{ text: "" }] }],
          },
          {
            object: "block",
            type: "table",
            nodes: [
              {
                object: "block",
                type: "table-row",
                nodes: [
                  {
                    object: "block",
                    type: "table-cell",
                    nodes: [{ object: "text", leaves: [{ text: "Name" }] }],
                  },
                  {
                    object: "block",
                    type: "table-cell",
                    nodes: [{ object: "text", leaves: [{ text: "Value" }] }],
                  },
                ],
              },
              {
                object: "block",
                type: "table-row",
                nodes: [
                  {
                    object: "block",
                    type: "table-cell",
                    nodes: [{ object: "text", leaves: [{ text: "STX" }] }],
                  },
                  {
                    object: "block",
                    type: "table-cell",
                    nodes: [{ object: "text", leaves: [{ text: "100" }] }],
                  },
                ],
              },
            ],
          },
        ],
      },
    };

    const md = slateToMarkdown(slateDoc, (url) =>
      url.includes("gaia.blockstack.org")
        ? `${LEGACY_IMAGE_SCHEME}deadbeef.png`
        : url,
    );

    expect(md).toBe(
      [
        "## Main Heading",
        "",
        "Hello **bold** and *italic* with `inline()` and underlined[Sigle](https://sigle.io)",
        "",
        "> Write freely.",
        "",
        "- First",
        "- Second",
        "",
        "![Chart](sigle-legacy-image://deadbeef.png)",
        "",
        "| Name | Value |",
        "| --- | --- |",
        "| STX | 100 |",
      ].join("\n"),
    );
  });
});

describe("htmlToMarkdown", () => {
  it("converts TipTap v2 HTML including Twitter embeds, CTA buttons, code blocks, and entities", () => {
    const html = [
      "<h2>Intro &amp; Context</h2>",
      "<p>Read <strong>more </strong>about <em>Stacks</em> and <code>Clarity</code>.</p>",
      '<div data-twitter="" data-twitter-id="1623793715134320640" url="https://twitter.com/muneeb/status/1623793715134320640" pasted="false"></div>',
      '<p><a href="https://x.com/haxBTC"><button data-size="lg">Follow @haxBTC</button></a></p>',
      '<pre><code class="language-typescript">const x = 1 &lt; 2;\n</code></pre>',
      "<blockquote><p>Own your words.</p></blockquote>",
      '<img src="https://gaia.hiro.so/hub/1abc/photos/l\'image (1).png" alt="Cover" />',
      "<hr>",
      "<ol><li><p>One</p></li><li><p>Two</p></li></ol>",
    ].join("");

    const md = htmlToMarkdown(html, (url) =>
      url.startsWith("https://gaia.hiro.so/")
        ? `${LEGACY_IMAGE_SCHEME}abcd1234.png`
        : url,
    );

    expect(md).toBe(
      [
        "## Intro & Context",
        "",
        "Read **more** about *Stacks* and `Clarity`.",
        "",
        "[https://twitter.com/muneeb/status/1623793715134320640](https://twitter.com/muneeb/status/1623793715134320640)",
        "",
        "[Follow @haxBTC](https://x.com/haxBTC)",
        "",
        "```typescript\nconst x = 1 < 2;\n```",
        "",
        "> Own your words.",
        "",
        "![Cover](sigle-legacy-image://abcd1234.png)",
        "",
        "---",
        "",
        "1. One",
        "2. Two",
      ].join("\n"),
    );
  });

  it("drops broken images when the resolver returns null", () => {
    const md = htmlToMarkdown(
      '<p>Before</p><img src="https://gaia.blockstack.org/hub/1abc/photos/missing.png" /><p>After</p>',
      () => null,
    );

    expect(md).toBe("Before\n\nAfter");
  });
});

describe("image & backup helpers", () => {
  it("decodes inline base64 data:image URIs and detects magic-byte extensions", () => {
    const pngHeader = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00,
    ]);
    const uri = `data:image/png;base64,${pngHeader.toString("base64")}`;

    const decoded = decodeDataImageUri(uri);
    expect(decoded).not.toBeNull();
    expect(decoded?.ext).toBe("png");
    expect(decoded?.buffer).toEqual(pngHeader);

    const jpgHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
    expect(detectImageExtension(jpgHeader, "no-extension")).toBe("jpg");
  });

  it("renders backup Markdown with YAML frontmatter and local image paths", () => {
    const out = renderBackupMarkdown(
      {
        id: "abc123",
        title: 'My "First" Story',
        createdAt: "2022-04-04T13:17:00.000Z",
        updatedAt: "2022-04-04T14:00:00.000Z",
        coverImageFile: "a1b2.png",
        metaTitle: "SEO Title",
      },
      "Hello!\n\n![](sigle-legacy-image://c3d4.jpg)",
    );

    expect(out).toContain(String.raw`title: "My \"First\" Story"`);
    expect(out).toContain('coverImage: "../images/a1b2.png"');
    expect(out).toContain("![](../images/c3d4.jpg)");
    expect(out).not.toContain(LEGACY_IMAGE_SCHEME);
  });

  it("slugifies titles and extracts plain-text excerpts", () => {
    expect(slugifyFilename("Café & Web3: 2022!", "fallback")).toBe(
      "cafe-web3-2022",
    );
    expect(slugifyFilename("???", "fallback")).toBe("fallback");
    expect(
      extractExcerpt(
        "## Heading\n\nHello **world** with [link](https://x.com) and ![](img.png)",
      ),
    ).toBe("Heading Hello world with link and");
  });
});

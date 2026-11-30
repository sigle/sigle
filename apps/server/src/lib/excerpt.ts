import type { Nodes } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

/** Characters of the excerpt, as many as Sigle's editor used to sign. */
export const EXCERPT_LENGTH = 350;

const plainTexts = (nodes: Array<Nodes>): Array<string> => nodes.map(plainText);

const plainText = (node: Nodes): string => {
  switch (node.type) {
    case "text":
    case "inlineCode":
    case "code":
      return node.value;
    case "break":
      return " ";
    // Not text of the post: images, raw HTML, link definitions and notes.
    case "image":
    case "imageReference":
    case "html":
    case "definition":
    case "footnoteDefinition":
    case "footnoteReference":
    case "thematicBreak":
    case "yaml":
      return "";
    // Blocks of blocks: separated by a blank line, as in the editor's text.
    case "root":
    case "blockquote":
    case "list":
    case "listItem":
    case "table":
      return plainTexts(node.children)
        .filter((text) => text.trim() !== "")
        .join("\n\n");
    case "tableRow":
      return plainTexts(node.children)
        .filter((text) => text !== "")
        .join(" ");
    // Line breaks inside a paragraph are spaces once rendered.
    case "paragraph":
    case "heading":
    case "tableCell":
      return plainTexts(node.children).join("").replaceAll(/\s+/g, " ").trim();
    // Inline nodes around text: emphasis, links, strikethrough.
    default:
      return plainTexts(node.children).join("");
  }
};

/**
 * The start of the plain text of a Markdown body (GitHub Flavored Markdown,
 * as the editor writes it), shown in post lists and RSS feeds. Empty when the
 * body has no text, such as an image-only post.
 */
export const excerptFromMarkdown = (markdown: string): string => {
  const tree = fromMarkdown(markdown, {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  });

  // Cut by code points, so an emoji is never split in half.
  return Array.from(plainText(tree).trim())
    .slice(0, EXCERPT_LENGTH)
    .join("")
    .trimEnd();
};
